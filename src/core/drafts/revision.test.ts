import { describe, expect, test } from "bun:test"
import { doc, p, text } from "../document/builders.testing"
import { draftItem } from "./drafts.testing"
import { canonicalBody, draftRevision, REVISION_LENGTH } from "./revision"

/** A made-up body, as Substack stores it: a JSON string. */
const BODY = JSON.stringify(doc(p(text("Hello there."))))

/** A draft with the body above, a subtitle and a schedule: every field the revision holds is set. */
function draft(parts: Record<string, unknown> = {}): Record<string, unknown> {
  return draftItem(7, {
    draft_title: "A made-up title",
    draft_subtitle: "A made-up subtitle",
    draft_body: BODY,
    postSchedules: [{ trigger_at: "2026-12-20T08:00:00.000Z" }],
    ...parts,
  })
}

describe("draftRevision", () => {
  test("is REVISION_LENGTH lowercase hex characters, and the same for the same draft", () => {
    expect(REVISION_LENGTH).toBe(32)
    expect(draftRevision(draft())).toMatch(/^[0-9a-f]{32}$/)
    expect(draftRevision(draft())).toBe(draftRevision(draft()))
  })

  test("is not changed by the time the draft was last saved or by a field it does not hold", () => {
    const base = draftRevision(draft())
    expect(draftRevision(draft({ draft_updated_at: "2027-01-01T00:00:00.000Z" }))).toBe(base)
    expect(draftRevision(draft({ comment_count: 9, surprise: { nested: [1] } }))).toBe(base)
  })

  test.each([
    ["the title", { draft_title: "Another title" }],
    ["the subtitle", { draft_subtitle: "Another subtitle" }],
    ["the body", { draft_body: JSON.stringify(doc(p(text("Changed.")))) }],
    ["the audience", { audience: "only_paid" }],
    ["the email setting", { should_send_email: false }],
    ["whether it is published", { is_published: true }],
    ["the schedule", { postSchedules: [{ trigger_at: "2026-12-21T08:00:00.000Z" }] }],
  ])("is changed by %s", (_name, parts) => {
    expect(draftRevision(draft(parts))).not.toBe(draftRevision(draft()))
  })

  test("a body as a string and as an object, with its keys in any order, is one revision", () => {
    const document = doc(p(text("Hello there.")))
    const shuffled = { content: document.content, type: "doc" }
    const revisions = [JSON.stringify(document), document, shuffled, JSON.stringify(shuffled)].map((body) =>
      draftRevision(draft({ draft_body: body })),
    )
    expect(new Set(revisions).size).toBe(1)
  })

  test("a body that is not JSON counts as the text it is", () => {
    const first = draftRevision(draft({ draft_body: "not json {" }))
    expect(draftRevision(draft({ draft_body: "not json {" }))).toBe(first)
    expect(draftRevision(draft({ draft_body: "not json }" }))).not.toBe(first)
  })

  test("a body that is absent or null is the same as an empty one", () => {
    const missing = draft()
    delete missing.draft_body
    const revisions = [missing, draft({ draft_body: null }), draft({ draft_body: "" })].map(draftRevision)
    expect(new Set(revisions).size).toBe(1)
  })

  test("a field that is missing or not text is empty, and a flag that is not true is false", () => {
    const bare = { id: 7 }
    expect(draftRevision(bare)).toBe(draftRevision({ id: 7, draft_title: 5, audience: null, should_send_email: "yes" }))
    expect(draftRevision(bare)).toMatch(/^[0-9a-f]{32}$/)
  })

  test("schedules in another order are one revision, and an entry that is no schedule is left out", () => {
    const first = { trigger_at: "2026-12-20T08:00:00.000Z" }
    const second = { trigger_at: "2026-12-22T08:00:00.000Z" }
    const base = draftRevision(draft({ postSchedules: [first, second] }))
    expect(draftRevision(draft({ postSchedules: [second, first] }))).toBe(base)
    expect(draftRevision(draft({ postSchedules: [first, second, null, "x", { trigger_at: 5 }] }))).toBe(base)
    expect(draftRevision(draft({ postSchedules: [first] }))).not.toBe(base)
    expect(draftRevision(draft({ postSchedules: "soon" }))).toBe(draftRevision(draft({ postSchedules: [] })))
  })

  test("never throws, whatever the reply holds", () => {
    const junk = [5, [[["x"]], [[]]], null, "text", { a: { b: [1, { c: [] }] } }, true]
    for (const value of junk) {
      for (const field of ["draft_title", "draft_subtitle", "draft_body", "audience", "postSchedules"]) {
        expect(draftRevision({ [field]: value })).toMatch(/^[0-9a-f]{32}$/)
      }
    }
  })
})

describe("canonicalBody", () => {
  test("is empty for a body that is absent or null, and the text itself when it is no JSON", () => {
    expect(canonicalBody(undefined)).toBe("")
    expect(canonicalBody(null)).toBe("")
    expect(canonicalBody("plain")).toBe("plain")
  })

  test("writes a JSON string and the same value as an object alike, with the keys sorted", () => {
    expect(canonicalBody('{"b":1,"a":[2]}')).toBe('{"a":[2],"b":1}')
    expect(canonicalBody({ b: 1, a: [2] })).toBe('{"a":[2],"b":1}')
  })
})
