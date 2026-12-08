import { describe, expect, test } from "bun:test"
import { doc, p, text } from "../document/builders.testing"
import { ToolError } from "../errors"
import { fakeCall } from "../substack/call.testing"
import { PROFILE_URL } from "../substack/client"
import { toolError } from "../substack/client.testing"
import { UNTRUSTED_NOTE } from "../substack/clip"
import { ownCall, ownMembership, ownProfile, OWN_PUBLICATION, profileWith } from "../substack/own-publication.testing"
import { draftReply, viewArgs, viewUrl } from "./drafts.testing"
import { draftRevision } from "./revision"
import { draftReadOutput } from "./schemas"
import { shapeDraft } from "./shape"
import { readDraft } from "./view"

/** A body of one made-up paragraph, as Substack stores it: a JSON string. */
const BODY = JSON.stringify(doc(p(text("Hello there."))))

describe("readDraft", () => {
  test("asks the profile, then the draft, as one read that writes nothing", async () => {
    const call = ownCall(() => draftReply(7, BODY))
    const result = await readDraft(viewArgs({ draft: "7" }), call)
    expect(call.requests).toEqual([PROFILE_URL, viewUrl(7)])
    expect(call.calls).toEqual([{ account: undefined, kind: "read" }])
    expect(result).toEqual({
      method: "view",
      account: "default",
      publication: { name: "Ann's Letter", host: "ann.substack.com", role: "admin" },
      info: shapeDraft(draftReply(7, BODY), OWN_PUBLICATION),
      revision: draftRevision(draftReply(7, BODY)),
      markdown: "Hello there.\n",
      omitted_blocks: 0,
      kept: 0,
      kept_types: [],
      clipped: [],
      note: UNTRUSTED_NOTE,
    })
  })

  test("a custom domain changes the host that is named, never the host that is asked", async () => {
    const profile = profileWith([ownMembership({}, { custom_domain: "www.ann.example" })])
    const call = ownCall(() => draftReply(7, BODY), profile)
    const result = await readDraft(viewArgs(), call)
    expect(call.requests).toEqual([PROFILE_URL, viewUrl(7)])
    expect(result.publication.host).toBe("www.ann.example")
    expect(result.info.edit_url).toBe("https://ann.substack.com/publish/post/7")
  })

  test("a publication the account is not admin of stops after the profile", async () => {
    const call = ownCall(() => draftReply(7, BODY), profileWith([ownMembership({ role: "writer" })]))
    const error = await toolError(readDraft(viewArgs({ publication: "ann" }), call))
    expect(error.code).toBe("forbidden")
    expect(call.requests).toEqual([PROFILE_URL])
  })

  test("passes the account to the call and returns the label that was used", async () => {
    const call = ownCall(() => draftReply(7, BODY), ownProfile(), "work")
    const result = await readDraft(viewArgs({ account: "work" }), call)
    expect(call.calls).toEqual([{ account: "work", kind: "read" }])
    expect(result.account).toBe("work")
  })

  test("the draft's fields come through the shape `list` gives", async () => {
    const reply = draftReply(7, BODY, {
      draft_title: "A made-up title",
      draft_subtitle: "A made-up subtitle",
      draft_created_at: "2026-12-01T08:00:00.000Z",
      postSchedules: [{ trigger_at: "2026-12-20T08:00:00Z" }],
    })
    const { info } = await readDraft(
      viewArgs(),
      ownCall(() => reply),
    )
    expect(info).toEqual(shapeDraft(reply, OWN_PUBLICATION))
    expect(info).toMatchObject({
      id: 7,
      title: "A made-up title",
      subtitle: "A made-up subtitle",
      created: "2026-12-01T08:00:00.000Z",
      scheduled_for: "2026-12-20T08:00:00.000Z",
    })
  })

  test("the revision is the draft's, whatever the order of the keys of its body", async () => {
    const reordered = JSON.stringify({ content: [], type: "doc" })
    const first = await readDraft(
      viewArgs(),
      ownCall(() => draftReply(7, JSON.stringify({ type: "doc", content: [] }))),
    )
    const second = await readDraft(
      viewArgs(),
      ownCall(() => draftReply(7, reordered)),
    )
    expect(first.revision).toMatch(/^[0-9a-f]{32}$/)
    expect(second.revision).toBe(first.revision)
    const edited = await readDraft(
      viewArgs(),
      ownCall(() => draftReply(7, BODY)),
    )
    expect(edited.revision).not.toBe(first.revision)
  })

  test("the result parses with the output schema", async () => {
    const result = await readDraft(
      viewArgs(),
      ownCall(() => draftReply(7, BODY)),
    )
    expect(draftReadOutput.safeParse(result).success).toBe(true)
  })
})

describe("readDraft's draft id", () => {
  test.each([
    ["7", 7],
    [" 7 ", 7],
    ["007", 7],
    ["123456789012345", 123456789012345],
  ])("%p reads draft %p", async (draft, id) => {
    const call = ownCall(() => draftReply(id, BODY))
    const result = await readDraft(viewArgs({ draft }), call)
    expect(result.info.id).toBe(id)
    expect(call.requests).toEqual([PROFILE_URL, viewUrl(id)])
  })

  test.each(["", "0", "abc", "-1", "1.5", "1234567890123456"])(
    "%p is refused before any call, without echoing it",
    async (draft) => {
      const call = ownCall(() => draftReply(7, BODY))
      const error = await toolError(readDraft(viewArgs({ draft }), call))
      expect(error.code).toBe("invalid_argument")
      expect(error.message).toBe("`draft` must be a draft's id: digits, greater than zero.")
      expect(call.requests).toEqual([])
      expect(call.calls).toEqual([])
    },
  )

  test("a missing draft is required, before any call", async () => {
    const call = ownCall(() => draftReply(7, BODY))
    const error = await toolError(readDraft(viewArgs({ draft: undefined }), call))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).toContain("`draft` is required by `view`")
    expect(call.requests).toEqual([])
  })

  test.each([
    ["limit", { limit: 3 }],
    ["cursor", { cursor: "abc" }],
  ])("`%s` is not an argument of `view`, and is refused before any call", async (name, parts) => {
    const call = ownCall(() => draftReply(7, BODY))
    const error = await toolError(readDraft(viewArgs(parts), call))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).toBe(`\`${name}\` is not an argument of \`view\`.`)
    expect(call.requests).toEqual([])
  })
})

describe("readDraft's failures", () => {
  test.each([
    ["not an object", "ok"],
    ["null", null],
    ["a list", []],
    ["a number", 3],
    ["an object with no id", { draft_body: BODY }],
    ["an object with an id of 0", { id: 0 }],
    ["an object with an id that is text", { id: "7" }],
    ["an object with an id that is not whole", { id: 1.5 }],
  ])("a reply that is %s is an upstream_error", async (_name, reply) => {
    const call = ownCall(() => reply)
    const error = await toolError(readDraft(viewArgs(), call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toEqual({ reason: "unexpected_reply" })
    expect(error.message).toBe("The draft did not come back as a draft.")
    expect(call.requests).toEqual([PROFILE_URL, viewUrl(7)])
  })

  test("a draft Substack does not know is a not_found that passes through, after the profile", async () => {
    const failure = new ToolError("not_found", "No such draft.")
    const call = ownCall(() => {
      throw failure
    })
    expect(await toolError(readDraft(viewArgs({ draft: "404" }), call))).toBe(failure)
    expect(call.requests).toEqual([PROFILE_URL, viewUrl(404)])
  })

  test("a ToolError of the profile passes through, and the draft is not asked for", async () => {
    const failure = new ToolError("unauthenticated", "no session", { details: { reason: "refused" } })
    const call = fakeCall(() => {
      throw failure
    })
    expect(await toolError(readDraft(viewArgs(), call))).toBe(failure)
    expect(call.requests).toEqual([PROFILE_URL])
  })
})
