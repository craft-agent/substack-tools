import { lookup as dnsLookup } from "node:dns/promises"
import { BlockList, isIP, type LookupFunction } from "node:net"

/** One address a name resolved to. */
export type ResolvedAddress = { address: string; family: 4 | 6 }

/** Looks a host name up: every address it has. Injectable; the default asks the system resolver. */
export type Lookup = (host: string) => Promise<readonly ResolvedAddress[]>

/** Why a name may not be reached without cookies, judged from the name alone. */
export type NameProblem = "address" | "no_dot" | "local_suffix"

/** The outcome of looking a public name up. */
export type Resolution =
  | { ok: true; addresses: readonly ResolvedAddress[] }
  | { ok: false; reason: NameProblem | "unresolved" | "private_address" }

/** The domain the signed-in session may talk to, and its subdomains. */
const SUBSTACK_DOMAIN = "substack.com"

/** Name endings that mark a host as local to a machine or a network. */
const LOCAL_SUFFIXES = ["local", "internal", "lan", "home", "localhost"] as const

/** IPv4 ranges that are not public, as `[network, prefix length]`. */
const NON_PUBLIC_IPV4: readonly (readonly [string, number])[] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
]

/** The only IPv6 block that holds public addresses: global unicast. */
const GLOBAL_UNICAST_IPV6: readonly [string, number] = ["2000::", 3]

/** IPv6 ranges inside global unicast that are not public, as `[network, prefix length]`. */
const NON_PUBLIC_IPV6: readonly (readonly [string, number])[] = [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
]

const nonPublic = new BlockList()
for (const [network, prefix] of NON_PUBLIC_IPV4) nonPublic.addSubnet(network, prefix, "ipv4")
for (const [network, prefix] of NON_PUBLIC_IPV6) nonPublic.addSubnet(network, prefix, "ipv6")

const globalUnicast = new BlockList()
globalUnicast.addSubnet(GLOBAL_UNICAST_IPV6[0], GLOBAL_UNICAST_IPV6[1], "ipv6")

/** The system resolver: every address of a name, in the order the system gives them. */
export const systemLookup: Lookup = async (host) => {
  const found = await dnsLookup(host, { all: true, verbatim: true })
  return found.map(({ address, family }) => ({ address, family: family === 6 ? 6 : 4 }))
}

/** A host name as the rules compare it: lowercased, trailing dots removed. */
export function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/\.+$/, "")
}

/** Whether the signed-in session may talk to this host: exactly `substack.com` or a name ending in `.substack.com`. */
export function isSubstackHost(host: string): boolean {
  const name = normalizeHost(host)
  return name === SUBSTACK_DOMAIN || name.endsWith(`.${SUBSTACK_DOMAIN}`)
}

function withoutBrackets(host: string): string {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host
}

/** Why a name may not be reached without cookies, judged from the name alone; `undefined` when it may be looked up. */
export function publicNameProblem(host: string): NameProblem | undefined {
  const name = normalizeHost(withoutBrackets(host))
  if (isIP(name) !== 0) return "address"
  if (name === "") return "no_dot"
  if (LOCAL_SUFFIXES.some((suffix) => name === suffix || name.endsWith(`.${suffix}`))) return "local_suffix"
  return name.includes(".") ? undefined : "no_dot"
}

/**
 * Whether an address is a public one: a globally routable unicast address.
 *
 * An IPv4-mapped IPv6 address (`::ffff:a.b.c.d`, in either textual form) is never public:
 * it lies outside `2000::/3`, so it is refused whatever IPv4 address it wraps.
 */
export function isPublicAddress(address: string): boolean {
  // A zone id scopes an address to one interface, which no public address needs.
  if (address.includes("%")) return false
  const version = isIP(address)
  if (version === 4) return !nonPublic.check(address, "ipv4")
  if (version === 6) return globalUnicast.check(address, "ipv6") && !nonPublic.check(address, "ipv6")
  return false
}

/**
 * Looks a public name up and judges what it answers.
 *
 * A name with a problem is refused without a lookup. A name that answers with any address that is
 * not public is refused as a whole, since one that answers with a mix can be steered. The lookup
 * runs once and is never retried; its failure is `unresolved`, never a throw.
 */
export async function resolvePublicHost(host: string, lookup: Lookup = systemLookup): Promise<Resolution> {
  const name = normalizeHost(withoutBrackets(host))
  const problem = publicNameProblem(name)
  if (problem !== undefined) return { ok: false, reason: problem }

  let found: readonly ResolvedAddress[]
  try {
    found = await lookup(name)
  } catch {
    return { ok: false, reason: "unresolved" }
  }
  if (found.length === 0) return { ok: false, reason: "unresolved" }
  if (!found.every(({ address }) => isPublicAddress(address))) return { ok: false, reason: "private_address" }

  const seen = new Set<string>()
  const addresses: ResolvedAddress[] = []
  for (const entry of found) {
    if (seen.has(entry.address)) continue
    seen.add(entry.address)
    addresses.push(entry)
  }
  return { ok: true, addresses }
}

function wantedFamily(family: unknown): 4 | 6 | undefined {
  if (family === 4 || family === "IPv4") return 4
  if (family === 6 || family === "IPv6") return 6
  return undefined
}

/**
 * A `lookup` in the shape `node:net`, `node:tls` and `node:https` take as an option, which answers
 * every name with the given addresses and never asks a resolver: the connection goes to the address
 * that was checked, whatever name it is opened with.
 */
export function pinnedLookup(addresses: readonly ResolvedAddress[]): LookupFunction {
  return (_hostname, options, callback) => {
    const pinned = addresses.map(({ address, family }) => ({ address, family }))
    const family = wantedFamily(options.family)
    const first = pinned.find((entry) => entry.family === family) ?? pinned[0]
    process.nextTick(() => {
      if (first === undefined) {
        callback(Object.assign(new Error("No pinned address"), { code: "ENOTFOUND" }), options.all === true ? [] : "")
      } else if (options.all === true) {
        callback(null, pinned)
      } else {
        callback(null, first.address, first.family)
      }
    })
  }
}
