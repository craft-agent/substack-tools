import { describe, expect, test } from "bun:test"
import type { FakeCall } from "../substack/call.testing"
import { PROFILE_URL } from "../substack/client"
import { toolError } from "../substack/client.testing"
import { membership, ownCall, ownMembership, ownProfile, profileWith } from "../substack/own-publication.testing"
import {
  API,
  draftReply,
  draftsReply,
  FIRST_PAGE,
  listArgs,
  prepublishArgs,
  prepublishReply,
  prepublishUrl,
  viewArgs,
  viewUrl,
} from "./drafts.testing"
import { readDrafts } from "./list"
import { readPrepublish } from "./prepublish"
import { readDraft } from "./view"

/** Each method with what it reads, the request it makes after the profile, and what a call of it answers. */
const METHODS = [
  { method: "list", request: FIRST_PAGE, read: readDrafts, args: listArgs, reply: () => draftsReply([]) },
  {
    method: "prepublish",
    request: prepublishUrl(7),
    read: readPrepublish,
    args: prepublishArgs,
    reply: () => prepublishReply(),
  },
  { method: "view", request: viewUrl(7), read: readDraft, args: viewArgs, reply: () => draftReply(7, null) },
] as const

/** Runs a method against `call`. */
function readWith(method: (typeof METHODS)[number], parts: Record<string, unknown>, call: FakeCall) {
  return method.read(method.args(parts), call)
}

/** A profile of an account that is admin of `ann` (on its own domain) and `second`, and writes for `third`. */
const PROFILE = profileWith([
  ownMembership({}, { custom_domain: "www.ann.example" }),
  membership(2, {}, { name: "Second", subdomain: "second" }),
  membership(3, { role: "contributor" }, { name: "Third", subdomain: "third" }),
])

describe.each(METHODS)("the drafts $method reads", (method) => {
  test.each([
    ["its name", "ann"],
    ["its host", "ann.substack.com"],
    ["its URL", "https://ann.substack.com/archive"],
    ["a link under open.substack.com/pub/", "https://open.substack.com/pub/ann"],
    ["its own domain", "www.ann.example"],
    ["its own domain without www", "ann.example"],
  ])("is found by %s, with the same two requests as when it is left out", async (_name, publication) => {
    const named = ownCall(method.reply, PROFILE)
    await readWith(method, { publication }, named)
    const left = ownCall(method.reply, PROFILE)
    await readWith(method, {}, left)
    expect(named.requests).toEqual([PROFILE_URL, method.request])
    expect(named.requests).toEqual(left.requests)
    expect(named.calls).toEqual([{ account: undefined, kind: "read" }])
  })

  test("another own publication is read on its own subdomain", async () => {
    const call = ownCall(method.reply, PROFILE)
    const result = await readWith(method, { publication: "second" }, call)
    expect(call.requests[0]).toBe(PROFILE_URL)
    expect(call.requests[1]).toStartWith("https://second.substack.com/api/v1/drafts")
    expect(result.publication).toEqual({ name: "Second", host: "second.substack.com", role: "admin" })
  })

  test("one the account is not admin of fails after the profile and before anything of it is read", async () => {
    for (const publication of ["third", "third.substack.com"]) {
      const call = ownCall(method.reply, PROFILE)
      const error = await toolError(readWith(method, { publication }, call))
      expect(error.code).toBe("forbidden")
      expect(error.details).toEqual({ reason: "not_owner", role: "contributor" })
      expect(call.requests).toEqual([PROFILE_URL])
      expect(call.calls).toHaveLength(1)
    }
  })

  test("one the account is not in fails with the hosts of its own", async () => {
    const call = ownCall(method.reply, PROFILE)
    const error = await toolError(readWith(method, { publication: "bob-secret" }, call))
    expect(error.code).toBe("not_found")
    expect(error.details).toEqual({
      reason: "not_own_publication",
      publications: ["www.ann.example", "second.substack.com"],
    })
    expect(error.message).not.toContain("secret")
    expect(call.requests).toEqual([PROFILE_URL])
  })

  test("an account with no publication of its own is told so", async () => {
    const call = ownCall(method.reply, profileWith([membership(3, { role: "contributor" })]))
    const error = await toolError(readWith(method, {}, call))
    expect(error.code).toBe("not_found")
    expect(error.details).toEqual({ reason: "no_publication" })
    expect(call.requests).toEqual([PROFILE_URL])
  })

  test.each(["@ann", "", "127.0.0.1", "not a host", "ftp://ann.substack.com"])(
    "refuses the publication %p before any call",
    async (publication) => {
      const call = ownCall(method.reply, ownProfile())
      const error = await toolError(readWith(method, { publication }, call))
      expect(error.code).toBe("invalid_argument")
      expect(error.message).not.toContain("ftp")
      expect(call.requests).toEqual([])
      expect(call.calls).toEqual([])
    },
  )

  test("reads the primary publication when none is named", async () => {
    const profile = profileWith([ownMembership({ is_primary: false }), membership(2, { is_primary: true })], {
      primaryPublication: { id: 2 },
    })
    const call = ownCall(method.reply, profile)
    await readWith(method, {}, call)
    expect(call.requests[1]).toStartWith("https://letter2.substack.com/api/v1/")
    expect(call.requests[1]).not.toStartWith(API)
  })
})
