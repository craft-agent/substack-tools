import { describe, expect, test } from "bun:test"
import { doc, p } from "../document/builders.testing"
import { OWN_PUBLICATION } from "../substack/own-publication.testing"
import { NOW } from "../substack/pacing.testing"
import type { ToolContext } from "../tool"
import { releaseTime } from "./release-time"
import { ASKED_AT, ASKED_ISO, ASKED_TRIGGER, scheduleArgs } from "./release.testing"
import { draftRevision } from "./revision"
import { gateSchedule, planSchedule, schedulable } from "./schedule-plan"
import { existingDraft, OLD_REVISION, refusal, scheduledDraft } from "./update.testing"

const TIME = releaseTime(ASKED_AT, NOW)
const PLAN = { id: 7, revision: OLD_REVISION, sendEmail: true, time: TIME }

/** A context whose runtime clock stands at `now`. */
function contextAt(now: number): ToolContext {
  return { cwd: "/", stateDir: "/state", runtime: { envPrefix: "TEST", cli: "test-cli", env: {}, now: () => now } }
}

/** The state of `reply` as a call that names its own revision finds it. */
function found(reply: Record<string, unknown>, sendEmail = true) {
  return schedulable(reply, OWN_PUBLICATION, { ...PLAN, revision: draftRevision(reply), sendEmail })
}

describe("what the arguments and the clock decide", () => {
  test("a call is planned as the draft's id, its revision, whether it emails and the time it asks for", () => {
    expect(planSchedule(scheduleArgs(), NOW)).toEqual(PLAN)
    expect(TIME).toMatchObject({ iso: ASKED_ISO, triggerAt: ASKED_TRIGGER })
    expect(planSchedule(scheduleArgs({ send_email: false, draft: " 7 " }), NOW)).toEqual({ ...PLAN, sendEmail: false })
  })

  test("the time is taken against the clock given", () => {
    const later = Date.parse(ASKED_ISO) - 60_000
    expect(refusal(() => planSchedule(scheduleArgs(), later)).details).toEqual({ reason: "at_too_soon" })
  })

  test.each([
    ["a draft that is not an id", { draft: "abc" }],
    ["a draft of 0", { draft: "0" }],
    ["a draft with a sign", { draft: "-7" }],
    ["a revision that is too short", { revision: OLD_REVISION.slice(1) }],
    ["a revision in capitals", { revision: "A".repeat(32) }],
    ["a revision that is empty", { revision: "" }],
    ["a time with no offset", { at: "2026-03-05T09:30:00" }],
    ["a time that is not a time", { at: "next week" }],
    ["a time that is too soon", { at: "2026-03-01T12:04:59Z" }],
    ["a time that is too far", { at: "2027-03-01T12:00:01Z" }],
  ])("refuses %s as invalid_argument, never echoing it", (_name, parts) => {
    const error = refusal(() => planSchedule(scheduleArgs(parts), NOW))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).not.toContain(OLD_REVISION)
    for (const value of Object.values(parts)) if (value !== "") expect(error.message).not.toContain(value)
  })

  test.each([
    ["a time with no offset", { at: "2026-03-05T09:30:00" }, "at_offset"],
    ["a time that is not a time", { at: "next week" }, "at_format"],
    ["a time that is too soon", { at: "2026-03-01T12:04:59Z" }, "at_too_soon"],
    ["a time that is too far", { at: "2027-03-01T12:00:01Z" }, "at_too_far"],
  ])("gives %s its own reason", (_name, parts, reason) => {
    expect(refusal(() => planSchedule(scheduleArgs(parts), NOW)).details).toEqual({ reason })
  })

  test("the draft and the revision are refused before the time is looked at", () => {
    const error = refusal(() => planSchedule(scheduleArgs({ draft: "abc", at: "nonsense" }), NOW))
    expect(error.details).toBeUndefined()
    expect(refusal(() => planSchedule(scheduleArgs({ revision: "xyz", at: "nonsense" }), NOW)).details).toBeUndefined()
  })

  test("the gate passes what the plan passes at the runtime's clock, and refuses what it refuses, contacting nothing", () => {
    expect(gateSchedule(scheduleArgs(), contextAt(NOW))).toBeUndefined()
    expect(gateSchedule(scheduleArgs({ send_email: false }), contextAt(NOW))).toBeUndefined()
    expect(refusal(() => gateSchedule(scheduleArgs({ draft: "abc" }), contextAt(NOW))).code).toBe("invalid_argument")
    expect(refusal(() => gateSchedule(scheduleArgs({ revision: "xyz" }), contextAt(NOW))).code).toBe("invalid_argument")
    expect(refusal(() => gateSchedule(scheduleArgs({ at: "2026-03-05T09:30:00" }), contextAt(NOW))).details).toEqual({
      reason: "at_offset",
    })
  })

  test("the gate measures the window by the runtime's clock, not by the machine's", () => {
    const edge = Date.parse(ASKED_ISO)
    expect(gateSchedule(scheduleArgs(), contextAt(edge - 5 * 60_000))).toBeUndefined()
    expect(refusal(() => gateSchedule(scheduleArgs(), contextAt(edge - 5 * 60_000 + 1))).details).toEqual({
      reason: "at_too_soon",
    })
    expect(refusal(() => gateSchedule(scheduleArgs(), contextAt(edge - 366 * 24 * 60 * 60_000))).details).toEqual({
      reason: "at_too_far",
    })
  })

  test("the gate needs a runtime and an absolute state directory", () => {
    expect(refusal(() => gateSchedule(scheduleArgs(), { cwd: "/" })).code).toBe("internal_error")
  })
})

describe("the draft a schedule is planned against", () => {
  test("a draft with a title, text and no schedule is schedulable, as the state a release reads", () => {
    expect(found(existingDraft())).toMatchObject({ revision: OLD_REVISION, scheduled: [], titled: true, words: 6 })
  })

  test("its email setting does not matter: either is schedulable", () => {
    for (const setting of [true, false, null, "yes"]) {
      for (const sendEmail of [true, false]) {
        expect(found(existingDraft({ should_send_email: setting }), sendEmail).scheduled).toEqual([])
      }
    }
  })

  test("a reply that is not the draft is an upstream_error, before anything else is looked at", () => {
    for (const reply of [[], null, existingDraft({ id: 8, is_published: true })]) {
      const error = refusal(() => schedulable(reply, OWN_PUBLICATION, PLAN))
      expect(error.code).toBe("upstream_error")
      expect(error.details).toEqual({ reason: "unexpected_reply" })
    }
  })

  test("a published draft is refused before its revision is looked at", () => {
    const error = refusal(() =>
      schedulable(existingDraft({ is_published: true, draft_title: "x" }), OWN_PUBLICATION, PLAN),
    )
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "published" })
  })

  test("a draft that is not as it was read is stale, before its schedule or its text is looked at", () => {
    const reply = scheduledDraft("2026-12-20T08:00:00.000Z", { draft_title: null })
    const error = refusal(() => schedulable(reply, OWN_PUBLICATION, PLAN))
    expect(error.code).toBe("stale")
    expect(error.details).toEqual({ reason: "revision" })
  })

  test("a draft that is scheduled already is refused, with how to schedule it anew, before its title and text are looked at", () => {
    const error = refusal(() => found(scheduledDraft("2026-12-20T08:00:00.000Z", { draft_title: null })))
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "scheduled" })
    expect(error.message).toContain("`substack_draft_unschedule`")
    expect(error.message).toContain("`substack_draft_read` `view`")
    expect(error.message).toContain("`revision`")
    expect(error.message).not.toContain("2026-12-20")
  })

  test("a draft that is scheduled for the very time asked is refused too", () => {
    expect(refusal(() => found(scheduledDraft(ASKED_ISO))).details).toEqual({ reason: "scheduled" })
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
