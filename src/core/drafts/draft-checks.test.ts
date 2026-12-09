import { describe, expect, test } from "bun:test"
import { draftReplyOf, requireRevision, revisionOf } from "./draft-checks"
import { REVISION_LENGTH } from "./revision"
import { existingDraft, OLD_REVISION, refusal } from "./update.testing"

describe("revisionOf", () => {
  test("gives a revision in its right form as it is", () => {
    expect(revisionOf(OLD_REVISION)).toBe(OLD_REVISION)
    expect(revisionOf("0".repeat(REVISION_LENGTH))).toBe("0".repeat(REVISION_LENGTH))
  })

  test.each([
    ["too short", OLD_REVISION.slice(1)],
    ["too long", `${OLD_REVISION}0`],
    ["in capitals", "A".repeat(REVISION_LENGTH)],
    ["not hex", "g".repeat(REVISION_LENGTH)],
    ["with spaces around it", ` ${OLD_REVISION} `],
    ["empty", ""],
  ])("refuses a revision that is %s as invalid_argument, without echoing it", (_name, value) => {
    const error = refusal(() => revisionOf(value))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).toContain(`${REVISION_LENGTH} lowercase hex characters`)
    expect(error.message).not.toContain(value.trim() || "never empty")
  })
})

describe("draftReplyOf", () => {
  test("gives the reply as a draft with the id asked for", () => {
    const reply = existingDraft()
    expect<unknown>(draftReplyOf(reply, 7)).toEqual(reply)
  })

  test.each([
    ["a list", []],
    ["text", "draft"],
    ["null", null],
    ["an object with no id", { draft_title: "x" }],
    ["an id that is text", { id: "7" }],
    ["an id that is not whole", { id: 7.5 }],
    ["an id of zero", { id: 0 }],
    ["another draft", existingDraft({ id: 8 })],
  ])("refuses %s as upstream_error, saying nothing of it", (_name, reply) => {
    const error = refusal(() => draftReplyOf(reply, 7))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toEqual({ reason: "unexpected_reply" })
    expect(error.message).toBe("The draft did not come back as the draft asked for.")
  })
})

describe("requireRevision", () => {
  test("gives the revision when it is the draft's", () => {
    expect(requireRevision(existingDraft(), OLD_REVISION)).toBe(OLD_REVISION)
  })

  test("a draft that has only been saved again is as it was read", () => {
    const saved = existingDraft({ draft_updated_at: "2027-01-01T00:00:00.000Z" })
    expect(requireRevision(saved, OLD_REVISION)).toBe(OLD_REVISION)
  })

  test("refuses another revision as stale, with nothing written and the read to make again", () => {
    const error = refusal(() => requireRevision(existingDraft({ draft_title: "Edited" }), OLD_REVISION))
    expect(error.code).toBe("stale")
    expect(error.details).toEqual({ reason: "revision" })
    expect(error.message).toContain("Nothing was written")
    expect(error.message).toContain("`substack_draft_read` `view`")
  })
})
