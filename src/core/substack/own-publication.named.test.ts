import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { PROFILE_URL } from "./client"
import { toolError } from "./client.testing"
import { namedPublication } from "./own-publication"
import { membership, OWN_PUBLICATION, ownMembership, profileWith, readOwn } from "./own-publication.testing"

/** A profile of one owned publication with its own domain, one owned without, and one the account only writes for. */
const PROFILE = profileWith([
  ownMembership({}, { custom_domain: "www.ann.example" }),
  membership(2, {}, { name: "Second", subdomain: "second" }),
  membership(3, { role: "contributor" }, { name: "Third", subdomain: "third", custom_domain: "third.example" }),
])

describe("namedPublication", () => {
  test("is null when the publication is left out", () => {
    expect(namedPublication(undefined)).toBeNull()
  })

  test.each([
    ["Ann", "ann.substack.com"],
    ["https://ann.substack.com/archive", "ann.substack.com"],
    ["https://open.substack.com/pub/ann/p/x", "ann.substack.com"],
    ["www.Ann.example", "www.ann.example"],
  ])("reads %s as %s", (value, host) => {
    expect(namedPublication(value)).toBe(host)
  })

  test.each(["", "  ", "@ann", "127.0.0.1", "not a host"])("refuses %p as invalid_argument", (value) => {
    expect(() => namedPublication(value)).toThrow(ToolError)
    try {
      namedPublication(value)
    } catch (error) {
      expect((error as ToolError).code).toBe("invalid_argument")
    }
  })
})

describe("ownPublication with a name", () => {
  test.each([
    ["its name", "ann"],
    ["its substack host", "ann.substack.com"],
    ["its URL", "https://ann.substack.com/p/x"],
    ["its open.substack.com link", "https://open.substack.com/pub/ann"],
    ["its own domain", "www.ann.example"],
    ["its own domain without www", "ann.example"],
    ["its URL on its own domain", "https://ann.example/archive"],
    ["its substack host with www", "https://www.ann.substack.com"],
  ])("finds the publication by %s", async (_name, value) => {
    const { own, call } = await readOwn(PROFILE, namedPublication(value))
    expect(own.id).toBe(OWN_PUBLICATION.id)
    expect(own.host).toBe("www.ann.example")
    expect(own.api).toBe("https://ann.substack.com/api/v1")
    expect(call.requests).toEqual([PROFILE_URL])
  })

  test("finds a publication that is not the primary one", async () => {
    expect((await readOwn(PROFILE, "second.substack.com")).own.id).toBe(2)
  })

  test("finds a publication whose profile writes its own domain with www", async () => {
    const profile = profileWith([membership(5, {}, { subdomain: "five", custom_domain: "www.five.example" })])
    expect((await readOwn(profile, "five.example")).own.id).toBe(5)
  })

  test("takes the admin membership when the publication is listed twice", async () => {
    const profile = profileWith([
      membership(1, { role: "writer" }, { subdomain: "dup" }),
      membership(1, {}, { subdomain: "dup" }),
    ])
    expect((await readOwn(profile, "dup.substack.com")).own.role).toBe("admin")
  })

  test.each(["third.substack.com", "third.example", "www.third.example"])(
    "refuses %s, where the account is no admin, as forbidden with its role",
    async (named) => {
      const error = await toolError(readOwn(PROFILE, named))
      expect(error.code).toBe("forbidden")
      expect(error.details).toEqual({ reason: "not_owner", role: "contributor" })
      expect(error.message).not.toContain("third")
    },
  )

  test("a publication the account is not in is not_found, with the hosts of its own", async () => {
    const error = await toolError(readOwn(PROFILE, "bob-secret.substack.com"))
    expect(error.code).toBe("not_found")
    expect(error.details).toEqual({
      reason: "not_own_publication",
      publications: ["www.ann.example", "second.substack.com"],
    })
    expect(error.message).not.toContain("secret")
    expect(error.message).not.toContain("bob")
  })

  test("lists at most 20 hosts and each once", async () => {
    const many = Array.from({ length: 25 }, (_, index) => membership(index + 1))
    const error = await toolError(readOwn(profileWith([...many, membership(1)]), "other.substack.com"))
    const { publications } = error.details as { publications: string[] }
    expect(publications).toHaveLength(20)
    expect(publications[0]).toBe("letter1.substack.com")
    expect(new Set(publications).size).toBe(20)
  })

  test("lists no host for an account with no publication of its own", async () => {
    const error = await toolError(readOwn(profileWith([membership(3, { role: "contributor" })]), "x.substack.com"))
    expect(error.details).toEqual({ reason: "not_own_publication", publications: [] })
  })
})
