import { isRecord } from "../describe"
import { ToolError } from "../errors"
import type { Profile, SubstackClient } from "./client"
import { failure } from "./client-reply"
import { clipCodePoints, oneLine } from "./clip"
import { hostOrNull, publicationHost, substackHost } from "./publications"

/** The role an account has in a publication it owns, as Substack words it. */
export const OWNER_ROLE = "admin"

/** The most code points of a publication's name a result keeps. */
const MAX_NAME_LENGTH = 100

/** The most code points of a role a result keeps. */
const MAX_ROLE_LENGTH = 40

/** The most publications `details.publications` lists. */
const MAX_LISTED_PUBLICATIONS = 20

/** What a host may start with without naming another publication. */
const WWW = "www."

/** One of the account's own publications, as its profile gives it. */
export type OwnPublication = {
  id: number
  /** The publication's name, one line, cut at 100 code points; null when the profile gives none. */
  name: string | null
  subdomain: string
  /** Its public host: its own domain when it reads as one, else `<subdomain>.substack.com`. */
  host: string
  /** The account's role in it, as Substack words it. */
  role: string
  /** The base of its API: `https://<subdomain>.substack.com/api/v1`, whatever its own domain. */
  api: string
}

/** A publication the profile lists, with what is needed to pick it. */
type Membership = {
  publication: OwnPublication
  /** The `<subdomain>.substack.com` host. */
  substackHost: string
  /** Its own domain, when it reads as one. */
  domain: string | null
  primary: boolean
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
}

/** `host` without a leading `www.`, so a publication is found written either way. */
function withoutWww(host: string): string {
  return host.startsWith(WWW) ? host.slice(WWW.length) : host
}

/** The membership `item` is, or null when it lacks a publication with an id and a subdomain, or a role. */
function membershipOf(item: unknown): Membership | null {
  if (!isRecord(item) || !isRecord(item.publication)) return null
  const { publication } = item
  const subdomain = typeof publication.subdomain === "string" ? publication.subdomain : ""
  const host = substackHost(subdomain)
  const role = typeof item.role === "string" ? clipCodePoints(oneLine(item.role), MAX_ROLE_LENGTH).text : ""
  if (!isPositiveInteger(publication.id) || host === null || role === "") return null
  const name = typeof publication.name === "string" ? oneLine(publication.name) : ""
  const domain = hostOrNull(publication.custom_domain)
  return {
    publication: {
      id: publication.id,
      name: name === "" ? null : clipCodePoints(name, MAX_NAME_LENGTH).text,
      subdomain,
      host: domain ?? host,
      role,
      api: `https://${host}/api/v1`,
    },
    substackHost: host,
    domain,
    primary: item.is_primary === true,
  }
}

/** The memberships of the profile that hold what a publication needs; the others are ignored. */
function membershipsOf(profile: Record<string, unknown>): Membership[] {
  const items: unknown[] = Array.isArray(profile.publicationUsers) ? profile.publicationUsers : []
  return items.flatMap((item) => membershipOf(item) ?? [])
}

function isOwn(membership: Membership): boolean {
  return membership.publication.role === OWNER_ROLE
}

/** The id of the publication the profile calls primary, or null. */
function primaryId(profile: Record<string, unknown>): number | null {
  const { primaryPublication } = profile
  return isRecord(primaryPublication) && isPositiveInteger(primaryPublication.id) ? primaryPublication.id : null
}

/** The own publication a call that names none reads: the profile's primary one, else one marked primary, else the first. */
function primaryOwn(profile: Record<string, unknown>, own: Membership[]): Membership {
  const id = primaryId(profile)
  const picked = own.find((membership) => id !== null && membership.publication.id === id) ?? own.find((m) => m.primary)
  if (picked !== undefined) return picked
  const [first] = own
  if (first === undefined) {
    throw new ToolError(
      "not_found",
      "The account has no publication of its own: it is admin of none. The person creates one on substack.com.",
      { details: { reason: "no_publication" } },
    )
  }
  return first
}

/** The membership `host` names, an owned one before another when the profile lists the publication twice. */
function namedOwn(memberships: Membership[], host: string): Membership {
  const wanted = withoutWww(host)
  const matches = memberships.filter(
    (membership) =>
      withoutWww(membership.substackHost) === wanted ||
      (membership.domain !== null && withoutWww(membership.domain) === wanted),
  )
  const match = matches.find(isOwn) ?? matches[0]
  if (match === undefined) {
    const hosts = [...new Set(memberships.filter(isOwn).map((membership) => membership.publication.host))]
    throw new ToolError("not_found", "The account has no publication by that name.", {
      details: { reason: "not_own_publication", publications: hosts.slice(0, MAX_LISTED_PUBLICATIONS) },
    })
  }
  if (!isOwn(match)) {
    throw new ToolError("forbidden", "The account is not admin of that publication, so it is not one of its own.", {
      details: { reason: "not_owner", role: match.publication.role },
    })
  }
  return match
}

/** The part of `own` a result names the publication it read by. */
export function publicationSummary({
  name,
  host,
  role,
}: OwnPublication): Pick<OwnPublication, "name" | "host" | "role"> {
  return { name, host, role }
}

/** The `<subdomain>.substack.com` host of `own`, whatever its own domain. */
export function ownSubstackHost({ subdomain }: Pick<OwnPublication, "subdomain">): string {
  return `${subdomain}.substack.com`
}

/**
 * Checks `publication` before anything is read: the host it names, or null
 * when it is left out. `invalid_argument` as `publicationHost` gives it.
 */
export function namedPublication(publication: string | undefined): string | null {
  return publication === undefined ? null : publicationHost(publication)
}

/**
 * The account's own publication, from one request: its profile. `named` is a
 * host from `namedPublication`, else the primary one is read. The account owns
 * a publication when it is `admin` of it. `not_found` when it owns none or
 * none by that name (`details.reason`, and `details.publications` for the
 * second), `forbidden` when it is in the publication without owning it; no
 * message says what was named. Failures of the profile pass through.
 */
export async function ownPublication(client: SubstackClient, named: string | null): Promise<OwnPublication> {
  return ownPublicationOf(await client.profile(), named)
}

/** The account's own publication as `ownPublication` picks it, from a profile that was already read. */
export function ownPublicationOf(profile: Profile, named: string | null): OwnPublication {
  const memberships = membershipsOf(profile)
  if (named !== null) return namedOwn(memberships, named).publication
  return primaryOwn(profile, memberships.filter(isOwn)).publication
}

/** The signed-in user's id, as the profile gives it: a positive safe integer, else `upstream_error`. */
export function userIdOf(profile: Profile): number {
  if (!isPositiveInteger(profile.id)) {
    throw failure("upstream_error", "unexpected_reply", "The profile did not say who is signed in.")
  }
  return profile.id
}

/**
 * What a write needs of the account: its own publication (see `ownPublication`) and the id of the signed-in user,
 * both from one profile request. The publication is picked first, so a publication that is not the account's own
 * fails as it does for a read.
 */
export async function signedInPublication(
  client: SubstackClient,
  named: string | null,
): Promise<{ own: OwnPublication; userId: number }> {
  const profile = await client.profile()
  const own = ownPublicationOf(profile, named)
  return { own, userId: userIdOf(profile) }
}
