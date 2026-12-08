import { ToolError } from "../errors"

/** The domain every Substack publication has a subdomain of. */
const SUBSTACK_DOMAIN = "substack.com"

/** The host of Substack's reader app, whose links name a publication in their path. */
const OPEN_HOST = `open.${SUBSTACK_DOMAIN}`

/** The hosts under Substack's own domain that are no publication's. */
const NOT_PUBLICATIONS: ReadonlySet<string> = new Set([
  SUBSTACK_DOMAIN,
  `www.${SUBSTACK_DOMAIN}`,
  OPEN_HOST,
  `api.${SUBSTACK_DOMAIN}`,
])

/** A publication's name: one DNS label. */
const NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/** A public host name: at least two labels and a TLD of letters, so no address, `localhost` or `host:port`. */
const HOST_PATTERN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

/** The path of a link in Substack's reader app that names a publication. */
const OPEN_PATH_PATTERN = /^\/pub\/([^/]+)(?:\/|$)/

/** The URL protocols of the web. */
export const WEB_PROTOCOLS: ReadonlySet<string> = new Set(["https:", "http:"])

/** The host of the publication whose subdomain is `subdomain`, or null when that is not one DNS label of a publication's name. */
export function substackHost(subdomain: string): string | null {
  const host = `${subdomain}.${SUBSTACK_DOMAIN}`
  return NAME_PATTERN.test(subdomain) && !NOT_PUBLICATIONS.has(host) ? host : null
}

function notAPublication(argument: string, why: string): ToolError {
  return new ToolError(
    "invalid_argument",
    `\`${argument}\` ${why}; give its name, \`name.${SUBSTACK_DOMAIN}\`, its URL, a link under \`${OPEN_HOST}/pub/\`, or its own domain.`,
  )
}

/** The host of the URL `text`, or of the publication a link in the reader app names. */
function hostOfUrl(text: string, argument: string): string {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw notAPublication(argument, "is not a readable URL")
  }
  if (!WEB_PROTOCOLS.has(url.protocol)) throw notAPublication(argument, "is not an http or https URL")
  const name = url.hostname === OPEN_HOST ? OPEN_PATH_PATTERN.exec(url.pathname)?.[1] : undefined
  if (name === undefined) return url.hostname
  if (!NAME_PATTERN.test(name)) throw notAPublication(argument, "names no publication")
  return `${name}.${SUBSTACK_DOMAIN}`
}

/**
 * The host a publication is named by: `name.substack.com` for a name, a
 * `name.substack.com` host (without `www.`), a URL of it or a link under
 * `open.substack.com/pub/`, and the host itself for a publication's own
 * domain. `invalid_argument` naming `argument` for anything else, a `@handle`
 * included (it names a person); the value is never echoed.
 */
export function publicationHost(value: string, argument = "publication"): string {
  const text = value.trim().toLowerCase()
  if (text === "") throw notAPublication(argument, "is empty")
  if (text.startsWith("@")) throw notAPublication(argument, "names a person, not a publication")
  let host: string
  if (text.includes("//")) {
    host = hostOfUrl(text, argument)
  } else {
    const first = text.split("/")[0]!
    host = NAME_PATTERN.test(first) ? `${first}.${SUBSTACK_DOMAIN}` : first
  }
  host = host.replace(/\.+$/, "")
  if (host.endsWith(`.${SUBSTACK_DOMAIN}`) && host.startsWith("www.")) host = host.slice("www.".length)
  if (NOT_PUBLICATIONS.has(host) || !HOST_PATTERN.test(host)) {
    throw notAPublication(argument, "names no publication")
  }
  return host
}

/** The host `value` names when `publicationHost` accepts it, else null; never throws. */
export function hostOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null
  try {
    return publicationHost(value)
  } catch {
    return null
  }
}
