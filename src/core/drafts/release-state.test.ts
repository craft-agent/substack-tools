import { describe, expect, test } from "bun:test"
import { doc, image, li, p, quote, text, ul } from "../document/builders.testing"
import { OWN_PUBLICATION } from "../substack/own-publication.testing"
import { OLD_WORDS } from "./release.testing"
import { releaseState, requireReleasable } from "./release-state"
import { draftRevision } from "./revision"
import { existingDraft, OLD_DOCUMENT, OLD_REVISION, refusal } from "./update.testing"

const WHEN = "2026-12-20T08:00:00.000Z"

/** The state of the draft `parts` change in `existingDraft()`, released by a call that names the revision the draft has. */
function stateOf(parts: Record<string, unknown> = {}) {
  const reply = existingDraft(parts)
  return releaseState(reply, OWN_PUBLICATION, { id: 7, revision: draftRevision(reply) })
}

/** The state of a draft whose body is `body`, as Substack sends it: a JSON string, unless it is given as something else. */
function stateOfBody(body: unknown) {
  return stateOf({ draft_body: typeof body === "string" ? body : JSON.stringify(body) })
}

describe("the state of a draft that may be released", () => {
  test("holds the draft as it is, its revision, its title, its words and no schedule", () => {
    const state = releaseState(existingDraft(), OWN_PUBLICATION, { id: 7, revision: OLD_REVISION })
    expect(state).toMatchObject({ revision: OLD_REVISION, scheduled: [], titled: true, words: OLD_WORDS })
    expect(state.current).toMatchObject({ id: 7, title: "Old title 9137", scheduled_for: null })
  })

  test("refuses a reply that is not the draft before anything else, even a published one", () => {
    for (const reply of [[], null, existingDraft({ id: 8, is_published: true })]) {
      const error = refusal(() => releaseState(reply, OWN_PUBLICATION, { id: 7, revision: OLD_REVISION }))
      expect(error.code).toBe("upstream_error")
      expect(error.details).toEqual({ reason: "unexpected_reply" })
    }
  })

  test("refuses a published draft before its revision is looked at, saying there is nothing left to release or cancel", () => {
    const error = refusal(() =>
      releaseState(existingDraft({ is_published: true, draft_title: "Edited" }), OWN_PUBLICATION, {
        id: 7,
        revision: OLD_REVISION,
      }),
    )
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "published" })
    expect(error.message).toBe("The draft is published already; there is nothing left to release or cancel.")
  })

  test("refuses another revision as stale", () => {
    const error = refusal(() =>
      releaseState(existingDraft({ draft_title: "Edited" }), OWN_PUBLICATION, { id: 7, revision: OLD_REVISION }),
    )
    expect(error.code).toBe("stale")
    expect(error.details).toEqual({ reason: "revision" })
  })

  test("a draft with no title or no text is still a state: only requireReleasable refuses it", () => {
    expect(stateOf({ draft_title: null })).toMatchObject({ titled: false })
    expect(stateOfBody(doc(p()))).toMatchObject({ words: 0 })
  })
})

describe("the title of a draft", () => {
  test.each([
    ["a title", "Old title", true],
    ["a title with spaces around it", "  Old title  ", true],
    ["no title", null, false],
    ["a blank title", " \n\t ", false],
    ["an empty title", "", false],
    ["a title that is a number", 7, false],
  ])("%s is titled: %p", (_name, title, titled) => {
    expect(stateOf({ draft_title: title }).titled).toBe(titled)
  })

  test("only `draft_title` counts: the title a listing gives does not", () => {
    expect(stateOf({ draft_title: null, title: "Listed title" }).titled).toBe(false)
  })
})

describe("the words of a draft's body", () => {
  test("counts the words of every text node, through the lists, quotes and paragraphs that hold them", () => {
    const body = doc(p(text("One two")), ul(li(p(text("three four five")))), quote(p(text("six"), text(" seven"))))
    expect(stateOfBody(body).words).toBe(7)
  })

  test("takes a body given as text and one given as an object alike", () => {
    expect(stateOfBody(OLD_DOCUMENT).words).toBe(OLD_WORDS)
    expect(stateOf({ draft_body: OLD_DOCUMENT }).words).toBe(OLD_WORDS)
  })

  test.each([
    ["spaces and new lines between words", "  a  b\n\n c\td ", 4],
    ["a single word", "word", 1],
    ["white space alone", " \n\t ", 0],
    ["no text", "", 0],
  ])("splits a text at white space: %s", (_name, value, words) => {
    expect(stateOfBody(doc(p(text(value)))).words).toBe(words)
  })

  test.each([
    ["text that is not JSON", "not json"],
    ["JSON that is null", "null"],
    ["JSON that is a number", "42"],
    ["JSON that is a list", "[1, 2]"],
    ["an empty text", ""],
    ["no body", undefined],
    ["a body that is null", null],
    ["a document with nothing in it", JSON.stringify(doc())],
    ["a document with an empty paragraph", JSON.stringify(doc(p()))],
  ])("holds no words in %s, and never throws", (_name, body) => {
    expect(stateOf({ draft_body: body }).words).toBe(0)
  })

  test("holds no words in a body of images alone, nor in text nodes that carry none", () => {
    const body: unknown = {
      type: "doc",
      content: [
        image({ src: "https://example.com/a.png", alt: "two words" }),
        {
          type: "paragraph",
          content: [{ type: "text", text: 42 }, { type: "text" }, { type: "mention", text: "a b" }],
        },
        { type: "paragraph", content: ["a b", null, 7] },
      ],
    }
    expect(stateOfBody(body).words).toBe(0)
  })

  test("counts text reached through `content` lists only", () => {
    const body = { type: "doc", content: [{ type: "paragraph", marks: [{ type: "text", text: "a b" }] }] }
    expect(stateOfBody(body).words).toBe(0)
    expect(stateOfBody({ type: "doc", content: [{ type: "text", text: "a b c" }] }).words).toBe(3)
  })
})

describe("the release times of a draft", () => {
  test("lists every one as Substack gives it, sorted", () => {
    const state = stateOf({
      postSchedules: [{ trigger_at: WHEN }, { trigger_at: "2026-12-19T08:00:00.000Z" }],
    })
    expect(state.scheduled).toEqual(["2026-12-19T08:00:00.000Z", WHEN])
    expect(state.current.scheduled_for).toBe(WHEN)
  })

  test("keeps a time that is text even when it is not a date, since Substack holds it", () => {
    const state = stateOf({ postSchedules: [{ trigger_at: "soon" }] })
    expect(state.scheduled).toEqual(["soon"])
    expect(state.current.scheduled_for).toBeNull()
  })

  test.each([
    ["no schedules", undefined],
    ["an empty list", []],
    ["schedules that are not a list", { trigger_at: WHEN }],
    ["entries with no time", [{}, { trigger_at: 5 }, null, "x"]],
  ])("holds none for %s", (_name, postSchedules) => {
    expect(stateOf({ postSchedules }).scheduled).toEqual([])
  })
})

describe("requireReleasable", () => {
  test("passes a draft with a title and text", () => {
    expect(() => requireReleasable(stateOf())).not.toThrow()
  })

  test("refuses a draft with no title, saying what to do and nothing of its body", () => {
    const error = refusal(() => requireReleasable(stateOf({ draft_title: " " })))
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "no_title" })
    expect(error.message).toContain("`substack_draft_update`")
    expect(error.message).not.toContain("Old first paragraph")
  })

  test("refuses a draft with no text, saying what to do and nothing of its title", () => {
    const error = refusal(() => requireReleasable(stateOf({ draft_body: JSON.stringify(doc(p())) })))
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "no_text" })
    expect(error.message).toContain("`substack_draft_update`")
    expect(error.message).not.toContain("Old title")
  })

  test("names the title first when a draft has neither", () => {
    const error = refusal(() => requireReleasable(stateOf({ draft_title: null, draft_body: "" })))
    expect(error.details).toEqual({ reason: "no_title" })
  })
})
