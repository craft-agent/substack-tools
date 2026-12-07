import { ToolError } from "../errors"
import { publicationHost, WEB_PROTOCOLS } from "../substack/publications"

/** What `post` names: a post's own id, or the publication's host and the post's slug. */
export type PostRef = { id: number } | { host: string; slug: string }

/** The hosts whose links carry a post's id rather than its slug. */
const SUBSTACK_APP_HOSTS: ReadonlySet<string> = new Set(["substack.com", "www.substack.com"])

/** The host of Substack's reader app, whose links name a publication in their path. */
const OPEN_HOST = "open.substack.com"

/** A post's numeric id: 1 to 15 digits. */
const ID_PATTERN = /^[0-9]{1,15}$/

/** The last segment of a link in the app, such as `p-218578359`. */
const APP_POST_SEGMENT = /^p-([0-9]{1,15})$/

/** The most characters a slug may hold once decoded. */
const MAX_SLUG_LENGTH = 300

/** What a slug must not hold: a character that ends or splits a path, or whitespace. */
const SLUG_FORBIDDEN = /[/?#\s]/

/** The segment that precedes a post's slug in its URL. */
const POST_SEGMENT = "p"

/** The segment of a reader-app link that precedes a publication's name. */
const PUB_SEGMENT = "pub"

function notAPost(why: string): ToolError {
  return new ToolError(
    "invalid_argument",
    `\`post\` ${why}; give the post's numeric id, or its URL: \`https://<publication>/p/<slug>\`, a link under \`${OPEN_HOST}/pub/<name>/p/\`, or a \`substack.com\` link ending in \`p-<id>\`.`,
  )
}

/** The id `digits` write, or null when it is zero. */
function positiveId(digits: string): number | null {
  const id = Number(digits)
  return id > 0 ? id : null
}

/** The id a link on Substack's own host carries (`/home/post/p-<id>`, `/@handle/p-<id>`, `/inbox/post/<id>`), or `invalid_argument`. */
function appPostId(segments: string[]): number {
  const last = segments.at(-1) ?? ""
  const inbox = segments.at(-2) === "post" && ID_PATTERN.test(last) ? last : undefined
  const id = positiveId(APP_POST_SEGMENT.exec(last)?.[1] ?? inbox ?? "")
  if (id === null) throw notAPost("is a substack.com link that carries no post id")
  return id
}

/** The host `publicationHost` makes of `url`, its refusal worded for `post`, which has no publication's name to ask for instead. */
function hostOf(url: string): string {
  try {
    return publicationHost(url, "post")
  } catch {
    throw notAPost("is a URL on no publication")
  }
}

/** The host of the publication a post link is on and the path segments after it; a link in the reader app names the publication in its path. */
function postHost(host: string, segments: string[]): { host: string; segments: string[] } {
  if (host !== OPEN_HOST) return { host: hostOf(`https://${host}`), segments }
  const name = segments[1]
  if (segments[0] !== PUB_SEGMENT || name === undefined) throw notAPost("is a URL of no post")
  return { host: hostOf(`https://${OPEN_HOST}/${PUB_SEGMENT}/${name}`), segments: segments.slice(2) }
}

/** The slug in the segment that follows `p/`, decoded; `invalid_argument` when it is not one. */
function slugOf(segment: string): string {
  let slug: string
  try {
    slug = decodeURIComponent(segment)
  } catch {
    throw notAPost("holds a post link with a badly encoded slug")
  }
  if (slug.length > MAX_SLUG_LENGTH || SLUG_FORBIDDEN.test(slug))
    throw notAPost("holds a post link with a slug that is not valid")
  return slug
}

/**
 * What `value` names: a post's numeric id, or a post's URL as Substack links
 * it (`https://<publication>/p/<slug>`, a link under `open.substack.com/pub/`,
 * or a `substack.com` link ending in `p-<id>`, which carries only the id).
 * `invalid_argument` naming `post` for anything else, never echoing the value.
 */
export function postRef(value: string): PostRef {
  const text = value.trim()
  if (ID_PATTERN.test(text)) {
    const id = positiveId(text)
    if (id !== null) return { id }
  }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw notAPost("is neither a post id nor a readable URL")
  }
  if (!WEB_PROTOCOLS.has(url.protocol)) throw notAPost("is not an http or https URL")
  const host = url.hostname.replace(/\.+$/, "")
  const segments = url.pathname.split("/").filter((segment) => segment !== "")
  if (SUBSTACK_APP_HOSTS.has(host)) return { id: appPostId(segments) }
  const post = postHost(host, segments)
  const [marker, slug] = post.segments
  if (marker !== POST_SEGMENT || slug === undefined) throw notAPost("is a URL of no post")
  return { host: post.host, slug: slugOf(slug) }
}
