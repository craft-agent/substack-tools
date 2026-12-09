import { describe, expect, test } from "bun:test"
import { OWN_PUBLICATION } from "../substack/own-publication.testing"
import { SCHEDULED_AT, SCHEDULED_REVISION, unscheduleArgs } from "./release.testing"
import { draftRevision } from "./revision"
import { cancellable, gateUnschedule, planUnschedule } from "./unschedule-plan"
import { existingDraft, OLD_REVISION, refusal, scheduledDraft } from "./update.testing"

const PLAN = { id: 7, revision: SCHEDULED_REVISION }

/** The state of `reply` as a call that names its own revision finds it. */
function found(reply: Record<string, unknown>) {
  return cancellable(reply, OWN_PUBLICATION, { id: 7, revision: draftRevision(reply) })
}

describe("what the arguments alone decide", () => {
  test("a call is planned as the draft's id and its revision", () => {
    expect(planUnschedule(unscheduleArgs())).toEqual(PLAN)
    expect(planUnschedule(unscheduleArgs({ draft: " 7 " }))).toEqual(PLAN)
  })

  test.each([
    ["a draft that is not an id", { draft: "abc" }],
    ["a draft of 0", { draft: "0" }],
    ["a draft with a sign", { draft: "-7" }],
    ["a revision that is too short", { revision: SCHEDULED_REVISION.slice(1) }],
    ["a revision that is too long", { revision: `${SCHEDULED_REVISION}0` }],
    ["a revision in capitals", { revision: "A".repeat(32) }],
    ["a revision that is empty", { revision: "" }],
  ])("refuses %s as invalid_argument, never echoing it", (_name, parts) => {
    const error = refusal(() => planUnschedule(unscheduleArgs(parts)))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).not.toContain(SCHEDULED_REVISION)
  })

  test("the gate passes what the plan passes and refuses what it refuses, reading and contacting nothing", () => {
    expect(gateUnschedule(unscheduleArgs())).toBeUndefined()
    expect(refusal(() => gateUnschedule(unscheduleArgs({ draft: "abc" }))).code).toBe("invalid_argument")
    expect(refusal(() => gateUnschedule(unscheduleArgs({ revision: "xyz" }))).code).toBe("invalid_argument")
  })
})

describe("the draft a cancellation is planned against", () => {
  test("a scheduled draft is cancellable, as the state a release reads", () => {
    expect(found(scheduledDraft(SCHEDULED_AT))).toMatchObject({
      revision: SCHEDULED_REVISION,
      scheduled: [SCHEDULED_AT],
      current: { id: 7, scheduled_for: SCHEDULED_AT },
    })
  })

  test("every release time is kept, sorted", () => {
    const reply = existingDraft({
      postSchedules: [{ trigger_at: "2026-12-21T08:00:00.000Z" }, { trigger_at: SCHEDULED_AT }],
    })
    expect(found(reply).scheduled).toEqual([SCHEDULED_AT, "2026-12-21T08:00:00.000Z"])
  })

  test("a draft with no title or text is cancellable: nothing about it is released", () => {
    expect(found(scheduledDraft(SCHEDULED_AT, { draft_title: null, draft_body: "" })).scheduled).toEqual([SCHEDULED_AT])
  })

  test("a reply that is not the draft is an upstream_error, before anything else is looked at", () => {
    for (const reply of [[], null, scheduledDraft(SCHEDULED_AT, { id: 8, is_published: true })]) {
      const error = refusal(() => cancellable(reply, OWN_PUBLICATION, PLAN))
      expect(error.code).toBe("upstream_error")
      expect(error.details).toEqual({ reason: "unexpected_reply" })
    }
  })

  test("a published draft is refused before its revision or its schedule is looked at", () => {
    const error = refusal(() =>
      cancellable(existingDraft({ is_published: true, draft_title: "x" }), OWN_PUBLICATION, PLAN),
    )
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "published" })
  })

  test("a draft that is not as it was read is stale, before it is found not to be scheduled", () => {
    const error = refusal(() => cancellable(existingDraft(), OWN_PUBLICATION, PLAN))
    expect(error.code).toBe("stale")
    expect(error.details).toEqual({ reason: "revision" })
  })

  test("a draft with no release is refused as not_scheduled, with nothing said of its text", () => {
    const error = refusal(() => cancellable(existingDraft(), OWN_PUBLICATION, { id: 7, revision: OLD_REVISION }))
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "not_scheduled" })
    expect(error.message).toContain("nothing to cancel")
    expect(error.message).not.toContain("Old title")
  })

  test.each([
    ["no schedules", { postSchedules: [] }],
    ["schedules that are not a list", { postSchedules: "soon" }],
    ["a schedule with no time", { postSchedules: [{}] }],
    ["a schedule whose time is not text", { postSchedules: [{ trigger_at: 5 }] }],
  ])("a draft with %s is not scheduled", (_name, parts) => {
    expect(refusal(() => found(existingDraft(parts))).details).toEqual({ reason: "not_scheduled" })
  })
})
