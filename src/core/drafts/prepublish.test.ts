import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { fakeCall } from "../substack/call.testing"
import { PROFILE_URL } from "../substack/client"
import { toolError } from "../substack/client.testing"
import { UNTRUSTED_NOTE } from "../substack/clip"
import { ownCall, ownMembership, ownProfile, profileWith } from "../substack/own-publication.testing"
import { prepublishArgs, prepublishReply, prepublishUrl } from "./drafts.testing"
import { readPrepublish } from "./prepublish"
import { draftReadOutput } from "./schemas"

describe("readPrepublish", () => {
  test("asks the profile, then the checks of the draft, as one read that writes nothing", async () => {
    const call = ownCall(() => prepublishReply())
    const result = await readPrepublish(prepublishArgs({ draft: "7" }), call)
    expect(call.requests).toEqual([PROFILE_URL, prepublishUrl(7)])
    expect(call.calls).toEqual([{ account: undefined, kind: "read" }])
    expect(result).toEqual({
      method: "prepublish",
      account: "default",
      publication: { name: "Ann's Letter", host: "ann.substack.com", role: "admin" },
      draft: 7,
      errors: [],
      suggestions: [{ identifier: "add_subtitle", details: {} }],
      clipped: [],
      note: UNTRUSTED_NOTE,
    })
  })

  test("a custom domain changes the host that is named, never the host that is asked", async () => {
    const profile = profileWith([ownMembership({}, { custom_domain: "www.ann.example" })])
    const call = ownCall(() => prepublishReply(), profile)
    const result = await readPrepublish(prepublishArgs(), call)
    expect(call.requests).toEqual([PROFILE_URL, prepublishUrl(7)])
    expect(result.publication.host).toBe("www.ann.example")
  })

  test("passes the account to the call and returns the label that was used", async () => {
    const call = ownCall(() => prepublishReply(), ownProfile(), "work")
    const result = await readPrepublish(prepublishArgs({ account: "work" }), call)
    expect(call.calls).toEqual([{ account: "work", kind: "read" }])
    expect(result.account).toBe("work")
  })

  test("the result parses with the output schema", async () => {
    const result = await readPrepublish(
      prepublishArgs(),
      ownCall(() => prepublishReply({ errors: [{ identifier: "x", n: 1, ok: false, text: "t" }] })),
    )
    expect(draftReadOutput.safeParse(result).success).toBe(true)
  })
})

describe("readPrepublish's draft id", () => {
  test.each([
    ["7", 7],
    [" 7 ", 7],
    ["\t7\n", 7],
    ["007", 7],
    ["123456789012345", 123456789012345],
  ])("%p reads draft %p", async (draft, id) => {
    const call = ownCall(() => prepublishReply())
    const result = await readPrepublish(prepublishArgs({ draft }), call)
    expect(result.draft).toBe(id)
    expect(call.requests).toEqual([PROFILE_URL, prepublishUrl(id)])
  })

  test.each(["", "  ", "0", "000", "abc", "-1", "+7", "1.5", "1e3", "7a", "12 3", "1234567890123456", "０７"])(
    "%p is refused before any call, without echoing it",
    async (draft) => {
      const call = ownCall(() => prepublishReply())
      const error = await toolError(readPrepublish(prepublishArgs({ draft }), call))
      expect(error.code).toBe("invalid_argument")
      expect(error.message).toBe("`draft` must be a draft's id: digits, greater than zero.")
      expect(call.requests).toEqual([])
      expect(call.calls).toEqual([])
    },
  )

  test("a missing draft is required, before any call", async () => {
    const call = ownCall(() => prepublishReply())
    const error = await toolError(readPrepublish(prepublishArgs({ draft: undefined }), call))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).toContain("`draft` is required by `prepublish`")
    expect(call.requests).toEqual([])
  })
})

describe("readPrepublish's failures", () => {
  test.each([
    ["not an object", "ok"],
    ["null", null],
    ["a list", []],
    ["a number", 3],
  ])("a reply that is %s is an upstream_error", async (_name, reply) => {
    const call = ownCall(() => reply)
    const error = await toolError(readPrepublish(prepublishArgs(), call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toEqual({ reason: "unexpected_reply" })
    expect(error.message).toBe("The checks of the draft did not come back as an object.")
    expect(call.requests).toEqual([PROFILE_URL, prepublishUrl(7)])
  })

  test("a draft Substack does not know is a not_found that passes through, after the profile", async () => {
    const failure = new ToolError("not_found", "No such draft.")
    const call = ownCall(() => {
      throw failure
    })
    expect(await toolError(readPrepublish(prepublishArgs({ draft: "404" }), call))).toBe(failure)
    expect(call.requests).toEqual([PROFILE_URL, prepublishUrl(404)])
  })

  test("a ToolError of the profile passes through, and the checks are not asked for", async () => {
    const failure = new ToolError("unauthenticated", "no session", { details: { reason: "refused" } })
    const call = fakeCall(() => {
      throw failure
    })
    expect(await toolError(readPrepublish(prepublishArgs(), call))).toBe(failure)
    expect(call.requests).toEqual([PROFILE_URL])
  })
})
