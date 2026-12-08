import { describe, expect, test } from "bun:test"
import { fakeCall } from "./call.testing"
import { PROFILE_URL } from "./client"
import { toolError } from "./client.testing"
import { ownPublication, ownPublicationOf, signedInPublication } from "./own-publication"
import { membership, OWN_PUBLICATION, ownMembership, ownProfile, profileWith } from "./own-publication.testing"

/** Reads the signed-in publication of `profile` for `named`, with the fake call it ran in. */
async function readSignedIn(profile: unknown, named: string | null = null) {
  const call = fakeCall(() => profile)
  return { call, outcome: call({ kind: "read" }, (client) => signedInPublication(client, named)) }
}

describe("signedInPublication", () => {
  test("gives the publication and the user's id from one profile request", async () => {
    const { call, outcome } = await readSignedIn(ownProfile())
    expect((await outcome).result).toEqual({ own: OWN_PUBLICATION, userId: 7 })
    expect(call.requests).toEqual([PROFILE_URL])
  })

  test("picks the named publication as ownPublication does, and refuses one that is not the account's own", async () => {
    const profile = profileWith([ownMembership(), membership(2, {}, { subdomain: "bob" })])
    expect((await (await readSignedIn(profile, "bob.substack.com")).outcome).result.own.id).toBe(2)
    const { outcome } = await readSignedIn(profileWith([ownMembership({ role: "writer" })]), "ann.substack.com")
    expect((await toolError(outcome)).code).toBe("forbidden")
  })

  test.each([
    ["a missing id", undefined],
    ["zero", 0],
    ["a negative id", -3],
    ["a fraction", 1.5],
    ["text", "7"],
    ["an unsafe integer", 2 ** 53],
  ])("refuses a profile with %s as the user's id as an unexpected reply", async (_name, id) => {
    const { outcome } = await readSignedIn(ownProfile({ id }))
    const error = await toolError(outcome)
    expect(error.code).toBe("upstream_error")
    expect(error.details).toEqual({ reason: "unexpected_reply" })
  })
})

describe("ownPublicationOf", () => {
  test("picks as ownPublication does, from a profile already read, and asks for nothing", async () => {
    const profile = ownProfile() as Parameters<typeof ownPublicationOf>[0]
    expect(ownPublicationOf(profile, null)).toEqual(OWN_PUBLICATION)
    const call = fakeCall(() => profile)
    const { result } = await call({ kind: "read" }, (client) => ownPublication(client, null))
    expect(result).toEqual(ownPublicationOf(profile, null))
  })

  test("does not look at the user's id, so a read of a publication never needs one", async () => {
    const profile = ownProfile({ id: undefined }) as Parameters<typeof ownPublicationOf>[0]
    expect(ownPublicationOf(profile, null)).toEqual(OWN_PUBLICATION)
  })
})
