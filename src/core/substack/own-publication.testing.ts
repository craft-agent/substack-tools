import { fakeCall, type FakeCall, type FakeWrite } from "./call.testing"
import { PROFILE_URL } from "./client"
import { ownPublication, type OwnPublication } from "./own-publication"

/** Fixtures the own-publication tests share: a profile shaped as Substack's, with made-up content. */

/** The id of the publication `ownProfile` is admin of. */
export const OWN_ID = 99

/** What `ownProfile` makes of its publication, as `ownPublication` reads it. */
export const OWN_PUBLICATION: OwnPublication = {
  id: OWN_ID,
  name: "Ann's Letter",
  subdomain: "ann",
  host: "ann.substack.com",
  role: "admin",
  api: "https://ann.substack.com/api/v1",
}

/**
 * One entry of a profile's `publicationUsers`: the account's membership of the
 * publication `id`, an `admin` one that is not primary. `parts` replace or add
 * keys of the membership, `publication` those of the publication in it; the
 * publication is `Letter <id>` on `letter<id>`, with no domain of its own.
 */
export function membership(
  id: number,
  parts: Record<string, unknown> = {},
  publication: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    user_id: 7,
    publication_id: id,
    role: "admin",
    is_primary: false,
    publication: { id, name: `Letter ${id}`, subdomain: `letter${id}`, custom_domain: null, ...publication },
    ...parts,
  }
}

/** The membership `ownProfile` has: the publication `OWN_PUBLICATION`, as the primary one; `parts` and `publication` as in `membership`. */
export function ownMembership(
  parts: Record<string, unknown> = {},
  publication: Record<string, unknown> = {},
): Record<string, unknown> {
  return membership(OWN_ID, { is_primary: true, ...parts }, { name: "Ann's Letter", subdomain: "ann", ...publication })
}

/**
 * The profile of a signed-in user with `memberships`; `parts` replace or add
 * keys. Its primary publication is `OWN_ID` unless `parts` say otherwise.
 */
export function profileWith(memberships: unknown[], parts: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 7,
    name: "Ann Example",
    handle: "annexample",
    primaryPublication: { id: OWN_ID, name: "Ann's Letter", subdomain: "ann" },
    publicationUsers: memberships,
    ...parts,
  }
}

/** The profile of a user who is admin of one publication, `OWN_PUBLICATION`, which is primary. */
export function ownProfile(parts: Record<string, unknown> = {}): Record<string, unknown> {
  return profileWith([ownMembership()], parts)
}

/**
 * A fake call whose client answers the profile with `profile` (an admin of
 * `OWN_PUBLICATION` by default) and every other read with `answer(url)`; its
 * writes are answered by `write`, as in `fakeCall`.
 */
export function ownCall(
  answer: (url: URL) => unknown,
  profile: unknown = ownProfile(),
  account?: string,
  write?: (request: FakeWrite) => unknown,
): FakeCall {
  return fakeCall((url) => (String(url) === PROFILE_URL ? profile : answer(url)), account, write)
}

/** What `ownPublication` makes of `profile` for `named`, with the fake call it ran in. */
export async function readOwn(
  profile: unknown,
  named: string | null = null,
): Promise<{ own: OwnPublication; call: FakeCall }> {
  const call = fakeCall(() => profile)
  const { result } = await call({ kind: "read" }, (client) => ownPublication(client, named))
  return { own: result, call }
}
