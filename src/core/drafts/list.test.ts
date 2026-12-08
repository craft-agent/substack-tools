import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { fakeCall } from "../substack/call.testing"
import { PROFILE_URL } from "../substack/client"
import { toolError } from "../substack/client.testing"
import { UNTRUSTED_NOTE } from "../substack/clip"
import { ownCall, ownMembership, ownProfile, profileWith } from "../substack/own-publication.testing"
import { draftItem, draftsReply, FIRST_PAGE, listArgs, pageUrl } from "./drafts.testing"
import { readDrafts } from "./list"
import { draftReadInput, draftReadOutput } from "./schemas"

describe("readDrafts", () => {
  test("asks the profile, then the first page of drafts, as one read", async () => {
    const call = ownCall(() => draftsReply([draftItem(3), draftItem(2)]))
    const result = await readDrafts(listArgs(), call)
    expect(call.requests).toEqual([PROFILE_URL, FIRST_PAGE])
    expect(call.calls).toEqual([{ account: undefined, kind: "read" }])
    expect(result).toMatchObject({
      method: "list",
      account: "default",
      publication: { name: "Ann's Letter", host: "ann.substack.com", role: "admin" },
      cursor: null,
      note: UNTRUSTED_NOTE,
    })
    expect(result.drafts.map((draft) => draft.id)).toEqual([3, 2])
  })

  test("a custom domain changes the host that is named, never the host that is asked or the editor's", async () => {
    const profile = profileWith([ownMembership({}, { custom_domain: "www.ann.example" })])
    const call = ownCall(() => draftsReply([draftItem(5)]), profile)
    const result = await readDrafts(listArgs(), call)
    expect(call.requests).toEqual([PROFILE_URL, FIRST_PAGE])
    expect(result.publication.host).toBe("www.ann.example")
    expect(result.drafts[0]!.edit_url).toBe("https://ann.substack.com/publish/post/5")
  })

  test("a draft as measured carries what the result names, and what Substack does not give is null", async () => {
    const call = ownCall(() => draftsReply([draftItem(7)]))
    const [draft] = (await readDrafts(listArgs(), call)).drafts
    expect(draft).toEqual({
      id: 7,
      title: "Draft 7",
      subtitle: null,
      audience: "everyone",
      type: "newsletter",
      created: null,
      updated: "2026-12-05T09:30:00.000Z",
      scheduled_for: null,
      emails_on_release: true,
      edit_url: "https://ann.substack.com/publish/post/7",
      clipped: [],
    })
  })

  test("a page with no drafts is empty and has no cursor", async () => {
    const result = await readDrafts(
      listArgs(),
      ownCall(() => draftsReply([])),
    )
    expect(result).toMatchObject({ drafts: [], cursor: null })
  })

  test("passes the account to the call and returns the label that was used", async () => {
    const call = ownCall(() => draftsReply([]), ownProfile(), "work")
    const result = await readDrafts(listArgs({ account: "work" }), call)
    expect(call.calls).toEqual([{ account: "work", kind: "read" }])
    expect(result.account).toBe("work")
  })

  test("the result parses with the output schema", async () => {
    const call = ownCall(() => draftsReply([draftItem(3), draftItem(2)], { hasMore: true }))
    const result = await readDrafts(listArgs({ limit: 2 }), call)
    expect(result.cursor).not.toBeNull()
    expect(draftReadOutput.safeParse(result).success).toBe(true)
  })
})

describe("readDrafts's limit", () => {
  test("asks for 20 drafts by default and for the limit that is given", async () => {
    const call = ownCall(() => draftsReply([]))
    await readDrafts(listArgs(), call)
    await readDrafts(listArgs({ limit: 7 }), call)
    await readDrafts(listArgs({ limit: 50 }), call)
    expect(call.requests.filter((url) => url !== PROFILE_URL)).toEqual([pageUrl(0, 20), pageUrl(0, 7), pageUrl(0, 50)])
  })

  test("the schema takes 50 and refuses 51, 0 and a fraction", () => {
    const parse = (limit: number) => draftReadInput.safeParse({ method: "list", limit }).success
    expect([parse(1), parse(50)]).toEqual([true, true])
    expect([parse(51), parse(0), parse(2.5)]).toEqual([false, false, false])
  })
})

describe("readDrafts's failures", () => {
  test.each([
    ["not an object", "drafts"],
    ["null", null],
    ["an object without posts", { hasMore: false }],
    ["an object with posts that are no list", { posts: {} }],
    ["a list with an item that is no object", [null]],
    ["with an item that is no object", { posts: [null] }],
    ["with an item that is a list", { posts: [[]] }],
    ["with an item without an id", { posts: [draftItem(1), { draft_title: "x" }] }],
    ["with an item whose id is 0", { posts: [{ id: 0 }] }],
    ["with an item whose id is a fraction", { posts: [{ id: 1.5 }] }],
    ["with an item whose id is text", { posts: [{ id: "4" }] }],
  ])("a reply %s is an upstream_error naming the publication", async (_name, reply) => {
    const call = ownCall(() => reply)
    const error = await toolError(readDrafts(listArgs(), call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toEqual({ reason: "unexpected_reply" })
    expect(error.message).toContain("ann.substack.com")
    expect(call.requests).toEqual([PROFILE_URL, FIRST_PAGE])
  })

  test("a ToolError of the page passes through, after the profile", async () => {
    const failure = new ToolError("rate_limited", "wait", { details: { retry_at: "2026-12-08T00:00:00.000Z" } })
    const call = ownCall(() => {
      throw failure
    })
    expect(await toolError(readDrafts(listArgs(), call))).toBe(failure)
    expect(call.requests).toEqual([PROFILE_URL, FIRST_PAGE])
  })

  test("a ToolError of the profile passes through, and the page is not asked for", async () => {
    const failure = new ToolError("unauthenticated", "no session", { details: { reason: "refused" } })
    const call = fakeCall(() => {
      throw failure
    })
    expect(await toolError(readDrafts(listArgs(), call))).toBe(failure)
    expect(call.requests).toEqual([PROFILE_URL])
  })
})
