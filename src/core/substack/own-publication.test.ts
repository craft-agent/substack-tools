import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { fakeCall } from "./call.testing"
import { PROFILE_URL } from "./client"
import { toolError } from "./client.testing"
import { ownPublication } from "./own-publication"
import { membership, OWN_PUBLICATION, ownMembership, ownProfile, profileWith, readOwn } from "./own-publication.testing"

describe("ownPublication without a name", () => {
  test("reads the profile, and only that", async () => {
    const { own, call } = await readOwn(ownProfile())
    expect(call.requests).toEqual([PROFILE_URL])
    expect(own).toEqual(OWN_PUBLICATION)
  })

  test("picks the publication the profile calls primary", async () => {
    const profile = profileWith([membership(1, { is_primary: true }), membership(2), membership(3)], {
      primaryPublication: { id: 2 },
    })
    expect((await readOwn(profile)).own.id).toBe(2)
  })

  test("picks the first one marked primary when the profile's primary is not among them", async () => {
    const profile = profileWith(
      [membership(1), membership(2, { is_primary: true }), membership(3, { is_primary: true })],
      {
        primaryPublication: { id: 77 },
      },
    )
    expect((await readOwn(profile)).own.id).toBe(2)
  })

  test("picks the first one when none is primary", async () => {
    const profile = profileWith([membership(4), membership(5)], { primaryPublication: null })
    expect((await readOwn(profile)).own.id).toBe(4)
  })

  test("skips a primary publication the account is not admin of", async () => {
    const profile = profileWith(
      [membership(1, { role: "contributor", is_primary: true }), membership(2), membership(3)],
      { primaryPublication: { id: 1 } },
    )
    expect((await readOwn(profile)).own.id).toBe(2)
  })

  test("takes a primary publication that is not a positive integer for none", async () => {
    const profile = profileWith([membership(4), membership(5, { is_primary: true })], {
      primaryPublication: { id: "5" },
    })
    expect((await readOwn(profile)).own.id).toBe(5)
  })

  test.each([
    ["no membership", []],
    ["only other roles", [membership(1, { role: "contributor" }), membership(2, { role: "writer" })]],
    ["a role that is not exactly admin", [membership(1, { role: "Admin" })]],
  ])("an account with %s has no publication of its own", async (_name, memberships) => {
    const error = await toolError(readOwn(profileWith(memberships)))
    expect(error.code).toBe("not_found")
    expect(error.details).toEqual({ reason: "no_publication" })
    expect(error.message).toContain("admin of none")
  })

  test.each([
    ["publicationUsers is absent", { publicationUsers: undefined }],
    ["publicationUsers is not a list", { publicationUsers: {} }],
  ])("an account whose profile %s has none", async (_name, parts) => {
    const error = await toolError(readOwn(ownProfile(parts)))
    expect(error.details).toEqual({ reason: "no_publication" })
  })
})

describe("ownPublication's reading of memberships", () => {
  test.each([
    ["not an object", "x"],
    ["null", null],
    ["without a publication", { role: "admin" }],
    ["with a publication that is not an object", { role: "admin", publication: 5 }],
    ["without an id", membership(1, {}, { id: undefined })],
    ["with an id of 0", membership(1, {}, { id: 0 })],
    ["with a fractional id", membership(1, {}, { id: 1.5 })],
    ["with an id that is text", membership(1, {}, { id: "1" })],
    ["without a subdomain", membership(1, {}, { subdomain: undefined })],
    ["with a subdomain that is not one label", membership(1, {}, { subdomain: "a.b" })],
    ["with a subdomain that is not text", membership(1, {}, { subdomain: 7 })],
    ["without a role", membership(1, { role: undefined })],
    ["with a blank role", membership(1, { role: " \n " })],
    ["with a role that is not text", membership(1, { role: 1 })],
  ])("ignores a membership %s", async (_name, bad) => {
    const profile = profileWith([bad, ownMembership()], { primaryPublication: null })
    expect((await readOwn(profile)).own).toEqual(OWN_PUBLICATION)
  })

  test("a profile of only malformed memberships has no publication", async () => {
    const error = await toolError(readOwn(profileWith([null, { role: "admin" }, membership(1, { role: "" })])))
    expect(error.details).toEqual({ reason: "no_publication" })
  })

  test("host prefers a custom domain that reads as one", async () => {
    const profile = ownProfile({ publicationUsers: [ownMembership({}, { custom_domain: "www.Ann.example" })] })
    expect((await readOwn(profile)).own.host).toBe("www.ann.example")
  })

  test.each([null, "not a host", "127.0.0.1", "ann.example:8443", 7, "@ann"])(
    "host is the subdomain's when the custom domain is %p",
    async (domain) => {
      const profile = profileWith([ownMembership({}, { custom_domain: domain })])
      expect((await readOwn(profile)).own.host).toBe("ann.substack.com")
    },
  )

  test("api is always on the subdomain, whatever the custom domain", async () => {
    const profile = profileWith([ownMembership({}, { custom_domain: "www.ann.example" })])
    const { own } = await readOwn(profile)
    expect(own.api).toBe("https://ann.substack.com/api/v1")
    expect(own.subdomain).toBe("ann")
  })

  test("the name is one line, cut at 100 code points, and null when there is none", async () => {
    const named = async (name: unknown) => (await readOwn(profileWith([ownMembership({}, { name })]))).own.name
    expect(await named("  Ann's \n  Letter ")).toBe("Ann's Letter")
    expect(await named("é".repeat(120))).toBe("é".repeat(100))
    expect(await named("b".repeat(100))).toBe("b".repeat(100))
    for (const none of ["", "  \n ", 5, null, undefined]) expect(await named(none)).toBeNull()
  })

  test("the role is one line and cut at 40 code points", async () => {
    const owner = await readOwn(profileWith([ownMembership({ role: " admin " })]))
    expect(owner.own.role).toBe("admin")
    const long = await toolError(
      readOwn(profileWith([membership(1, { role: `x${"y".repeat(60)}` })]), "letter1.substack.com"),
    )
    expect(long.details).toEqual({ reason: "not_owner", role: `x${"y".repeat(39)}` })
  })
})

describe("ownPublication's failures", () => {
  test("a ToolError of the profile passes through", async () => {
    const failure = new ToolError("unauthenticated", "no session", { details: { reason: "refused" } })
    const call = fakeCall(() => {
      throw failure
    })
    const error = await toolError(call({ kind: "read" }, (client) => ownPublication(client, null)))
    expect(error).toBe(failure)
    expect(call.requests).toEqual([PROFILE_URL])
  })

  test("a named publication is not looked for when the profile fails", async () => {
    const call = fakeCall(() => {
      throw new ToolError("rate_limited", "wait")
    })
    const error = await toolError(call({ kind: "read" }, (client) => ownPublication(client, "ann.substack.com")))
    expect(error.code).toBe("rate_limited")
  })
})
