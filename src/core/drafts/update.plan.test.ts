import { describe, expect, test } from "bun:test"
import { doc, p, text } from "../document/builders.testing"
import { nodeMarker } from "../document/marker"
import { OWN_PUBLICATION } from "../substack/own-publication.testing"
import { BUTTON } from "./create.testing"
import { draftRevision } from "./revision"
import { planDraftChange } from "./update-change"
import { planUpdate } from "./update-plan"
import { existingDraft, OLD_MARKDOWN, OLD_REVISION, refusal, scheduledDraft, updateArgs } from "./update.testing"

const PAYWALL = { type: "paywall" }

/** The change `parts` make to `reply`, planned as the prompt and the write plan it. */
function planned(parts: Record<string, unknown> = {}, reply: unknown = existingDraft()) {
  return planDraftChange(reply, OWN_PUBLICATION, planUpdate(updateArgs(parts)))
}

describe("the draft a change is planned against", () => {
  test.each([
    ["a list", []],
    ["text", "draft"],
    ["null", null],
    ["an object with no id", { draft_title: "x" }],
    ["an object with an id that is text", { id: "7" }],
    ["an object with an id that is not whole", { id: 7.5 }],
    ["an object with another id", existingDraft({ id: 8 })],
  ])("a reply that is %s is an upstream_error, before anything else is looked at", (_name, reply) => {
    const error = refusal(() => planned({}, reply))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toEqual({ reason: "unexpected_reply" })
  })

  test("a published draft is refused as invalid_argument, before its revision is looked at", () => {
    const error = refusal(() => planned({}, existingDraft({ is_published: true })))
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "published" })
    expect(error.message).toContain("a person edits it on Substack")
  })

  test("a draft that is not as it was read is stale, with nothing written, and says to read it again", () => {
    const error = refusal(() => planned({}, existingDraft({ draft_title: "Edited in the browser" })))
    expect(error.code).toBe("stale")
    expect(error.details).toEqual({ reason: "revision" })
    expect(error.message).toContain("Nothing was written")
    expect(error.message).toContain("`substack_draft_read` `view`")
  })

  test("a revision that is another draft's is stale too", () => {
    const other = draftRevision(existingDraft({ draft_title: "Another draft" }))
    expect(refusal(() => planned({ revision: other })).details).toEqual({ reason: "revision" })
  })

  test("a draft that has only been saved again is as it was read", () => {
    const change = planned({}, existingDraft({ draft_updated_at: "2027-01-01T00:00:00.000Z" }))
    expect(change.revision).toBe(OLD_REVISION)
  })

  test("a change of one field needs no body: it plans none, and names the draft as it is", () => {
    const change = planned({ title: "New" })
    expect(change).toMatchObject({ revision: OLD_REVISION, localImages: [], dropped: [], added: [] })
    expect(change.document).toBeUndefined()
    expect(change.current).toMatchObject({ id: 7, title: "Old title 9137", scheduled_for: null })
  })

  test("a draft whose body is no document is not read for a change that gives no body, and refuses one that does", () => {
    const reply = existingDraft({ draft_body: "not json" })
    const revision = draftRevision(reply)
    expect(planned({ revision, title: "New" }, reply)).toMatchObject({ dropped: [] })
    const error = refusal(() => planned({ revision, title: undefined, markdown: "x" }, reply))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toEqual({ reason: "unexpected_document" })
  })

  test("a scheduled draft says when, and whether its release emails", () => {
    const reply = scheduledDraft()
    const change = planned({ revision: draftRevision(reply) }, reply)
    expect(change.current).toMatchObject({ scheduled_for: "2026-12-20T08:00:00.000Z", emails_on_release: true })
  })
})

describe("a new body over the nodes the draft carries whole", () => {
  const markdownWith = (...blocks: string[]): string => `${blocks.join("\n\n")}\n`
  const marker = nodeMarker(BUTTON)

  /** The new body's refusal, or the change when it passes. */
  function change(markdown: string, replace?: boolean) {
    return planned({ title: undefined, markdown, ...(replace === undefined ? {} : { replace_unsupported: replace }) })
  }

  test("the draft's own Markdown, as it was read, changes no node", () => {
    const result = change(OLD_MARKDOWN)
    expect(result.dropped).toEqual([])
    expect(result.added).toEqual([])
    expect(result.document?.content?.map((node) => node.type)).toEqual(["paragraph", "button", "paragraph"])
  })

  test("a marker that moved is no change", () => {
    const moved = markdownWith("Old last paragraph.", marker, "Old first paragraph.")
    expect(change(moved).dropped).toEqual([])
    expect(change(moved).added).toEqual([])
  })

  test("a marker that is gone is refused, with the count and the types, and passes when the call says to let it go", () => {
    const removed = markdownWith("Old first paragraph.", "Old last paragraph.")
    const error = refusal(() => change(removed))
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({
      reason: "kept_nodes_changed",
      dropped: 1,
      added: 0,
      dropped_types: ["button"],
      added_types: [],
    })
    expect(error.message).toContain("lose or alter 1 node the draft carries whole")
    expect(error.message).not.toContain("add ")
    expect(error.message).toContain("`substack_draft_read` `view`")
    expect(error.message).toContain("keep every `substack-node` comment exactly as read")
    expect(error.message).toContain("`replace_unsupported: true`")
    const allowed = change(removed, true)
    expect(allowed.dropped.map((node) => node.type)).toEqual(["button"])
    expect(allowed.added).toEqual([])
  })

  test("a marker that was altered by one byte is a node lost and a node added", () => {
    const altered = nodeMarker({ ...BUTTON, attrs: { ...BUTTON.attrs, text: "Subscribe!" } })
    const error = refusal(() => change(markdownWith("Old first paragraph.", altered)))
    expect(error.details).toEqual({
      reason: "kept_nodes_changed",
      dropped: 1,
      added: 1,
      dropped_types: ["button"],
      added_types: ["button"],
    })
    expect(error.message).toContain("lose or alter 1 node the draft carries whole and add 1 node it did not have")
    const allowed = change(markdownWith("Old first paragraph.", altered), true)
    expect([allowed.dropped.length, allowed.added.length]).toEqual([1, 1])
  })

  test("a marker that is duplicated is a node added, counted with its multiplicity", () => {
    const error = refusal(() => change(markdownWith(OLD_MARKDOWN, marker, marker)))
    expect(error.details).toMatchObject({ dropped: 0, added: 2, dropped_types: [], added_types: ["button", "button"] })
    expect(error.message).toContain("The new body would add 2 nodes it did not have.")
    expect(change(markdownWith(OLD_MARKDOWN, marker), true).added).toHaveLength(1)
  })

  test("a marker that is new is a node added", () => {
    const error = refusal(() => change(markdownWith(OLD_MARKDOWN, nodeMarker(PAYWALL))))
    expect(error.details).toMatchObject({ dropped: 0, added: 1, added_types: ["paywall"] })
    expect(change(markdownWith(OLD_MARKDOWN, nodeMarker(PAYWALL)), true).added).toEqual([PAYWALL])
  })

  test("two of one node and one of them kept loses one", () => {
    const reply = existingDraft({ draft_body: JSON.stringify(doc(p(text("A.")), BUTTON, BUTTON)) })
    const revision = draftRevision(reply)
    const args = updateArgs({ revision, title: undefined, markdown: markdownWith("A.", marker) })
    const error = refusal(() => planDraftChange(reply, OWN_PUBLICATION, planUpdate(args)))
    expect(error.details).toMatchObject({ dropped: 1, added: 0, dropped_types: ["button"] })
  })

  test("a call that lets nodes go still refuses constructs that have no form in a document", () => {
    const error = refusal(() => change("<div>x</div>", true))
    expect(error.details).toMatchObject({ reason: "unconverted" })
  })

  test("`replace_unsupported` changes nothing when no node is lost or added", () => {
    const result = change(OLD_MARKDOWN, true)
    expect([result.dropped, result.added]).toEqual([[], []])
  })

  test("the new document is built like the old one: an attribute its paragraphs share is on a new paragraph", () => {
    const shared = { textAlign: null, indent: 0 }
    const like = doc(
      { type: "paragraph", attrs: shared, content: [text("a")] },
      { type: "paragraph", attrs: shared, content: [text("b")] },
    )
    const reply = existingDraft({ draft_body: JSON.stringify(like) })
    const args = updateArgs({ revision: draftRevision(reply), title: undefined, markdown: "New text.\n" })
    const result = planDraftChange(reply, OWN_PUBLICATION, planUpdate(args))
    expect(result.document?.content).toEqual([{ type: "paragraph", attrs: shared, content: [text("New text.")] }])
  })

  test("the images of the new body are in its document", () => {
    const result = change(markdownWith(OLD_MARKDOWN, "![a](/a.png)", "![b](~/b.png)"))
    expect(result.localImages.map(({ path }) => path)).toEqual(["/a.png", "~/b.png"])
  })
})
