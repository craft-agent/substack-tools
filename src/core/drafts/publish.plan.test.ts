import { describe, expect, test } from "bun:test"
import { doc, p } from "../document/builders.testing"
import { OWN_PUBLICATION } from "../substack/own-publication.testing"
import { gatePublish, planPublish, publishable } from "./publish-plan"
import { publishArgs } from "./release.testing"
import { draftRevision } from "./revision"
import { existingDraft, OLD_REVISION, refusal, scheduledDraft } from "./update.testing"

const PLAN = { id: 7, revision: OLD_REVISION, sendEmail: true }

/** The state of `reply` as a call that names its own revision finds it. */
function found(reply: Record<string, unknown>, sendEmail = true) {
  return publishable(reply, OWN_PUBLICATION, { id: 7, revision: draftRevision(reply), sendEmail })
}

describe("what the arguments alone decide", () => {
  test("a call is planned as the draft's id, its revision and whether it emails", () => {
    expect(planPublish(publishArgs())).toEqual(PLAN)
    expect(planPublish(publishArgs({ send_email: false, draft: " 7 " }))).toEqual({ ...PLAN, sendEmail: false })
  })

  test.each([
    ["a draft that is not an id", { draft: "abc" }],
    ["a draft of 0", { draft: "0" }],
    ["a draft with a sign", { draft: "-7" }],
    ["a revision that is too short", { revision: OLD_REVISION.slice(1) }],
    ["a revision that is too long", { revision: `${OLD_REVISION}0` }],
    ["a revision in capitals", { revision: "A".repeat(32) }],
    ["a revision that is empty", { revision: "" }],
  ])("refuses %s as invalid_argument, never echoing it", (_name, parts) => {
    const error = refusal(() => planPublish(publishArgs(parts)))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).not.toContain(OLD_REVISION)
  })

  test("the gate passes what the plan passes and refuses what it refuses, reading and contacting nothing", () => {
    expect(gatePublish(publishArgs())).toBeUndefined()
    expect(gatePublish(publishArgs({ send_email: false }))).toBeUndefined()
    expect(refusal(() => gatePublish(publishArgs({ draft: "abc" }))).code).toBe("invalid_argument")
    expect(refusal(() => gatePublish(publishArgs({ revision: "xyz" }))).code).toBe("invalid_argument")
  })
})

describe("the draft a publication is planned against", () => {
  test("a draft with a title, text and no schedule is publishable, as the state a release reads", () => {
    expect(found(existingDraft())).toMatchObject({ revision: OLD_REVISION, scheduled: [], titled: true, words: 6 })
  })

  test("a reply that is not the draft is an upstream_error, before anything else is looked at", () => {
    for (const reply of [[], null, existingDraft({ id: 8, is_published: true })]) {
      const error = refusal(() => publishable(reply, OWN_PUBLICATION, PLAN))
      expect(error.code).toBe("upstream_error")
      expect(error.details).toEqual({ reason: "unexpected_reply" })
    }
  })

  test("a published draft is refused before its revision is looked at", () => {
    const error = refusal(() =>
      publishable(existingDraft({ is_published: true, draft_title: "x" }), OWN_PUBLICATION, PLAN),
    )
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "published" })
  })

  test("a draft that is not as it was read is stale, before its schedule or its text is looked at", () => {
    const reply = scheduledDraft("2026-12-20T08:00:00.000Z", { draft_title: null })
    const error = refusal(() => publishable(reply, OWN_PUBLICATION, PLAN))
    expect(error.code).toBe("stale")
    expect(error.details).toEqual({ reason: "revision" })
  })

  test("a scheduled draft is refused, with the tool that cancels its release, before its title and text are looked at", () => {
    const error = refusal(() => found(scheduledDraft("2026-12-20T08:00:00.000Z", { draft_title: null })))
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "scheduled" })
    expect(error.message).toContain("`substack_draft_unschedule`")
    expect(error.message).toContain("`substack_draft_read` `view`")
    expect(error.message).not.toContain("2026-12-20")
  })

  test("a draft with a schedule whose time is not a date is scheduled too", () => {
    expect(refusal(() => found(existingDraft({ postSchedules: [{ trigger_at: "soon" }] }))).details).toEqual({
      reason: "scheduled",
    })
  })

  test.each([
    ["no title", "no_title", { draft_title: " " }],
    ["no text", "no_text", { draft_body: JSON.stringify(doc(p())) }],
    ["neither", "no_title", { draft_title: null, draft_body: "" }],
  ])("a draft with %s is refused as %s, whether or not it emails", (_name, reason, parts) => {
    for (const sendEmail of [true, false]) {
      const error = refusal(() => found(existingDraft(parts), sendEmail))
      expect(error.code).toBe("invalid_argument")
      expect(error.details).toEqual({ reason })
    }
  })
})
