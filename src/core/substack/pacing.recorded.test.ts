import { describe, expect, test } from "bun:test"
import type { ClientReport } from "./client"
import { DAY_MS, HOUR_MS, recorded, type CallKind } from "./pacing"
import { MINUTE_MS, NOW, ago, iso, pacingState } from "./pacing.testing"
import type { PacingState } from "./pacing-state"

const FINGERPRINT = "fp-a"
const OTHER_FINGERPRINT = "fp-b"
const NOW_ISO = iso(NOW)

/** A report that leaves `wrote` out: a call of kind `write` then did write, which `pacing.written.test.ts` varies. */
type Report = Omit<ClientReport, "wrote">

const CONTACTED: Report = { contacted: true }

function record(state: PacingState, report: Report, kind: CallKind = "read", fingerprint = FINGERPRINT) {
  return recorded(state, kind, fingerprint, { wrote: kind === "write", ...report }, NOW)
}

describe("recorded: counting", () => {
  test("a contacted read is appended after the earlier ones", () => {
    const state = pacingState({ reads: [ago(HOUR_MS)], writes: [ago(MINUTE_MS)] })
    expect(record(state, CONTACTED)).toEqual({ ...state, reads: [ago(HOUR_MS), NOW] })
  })

  test("a contacted write is appended to the writes only", () => {
    const state = pacingState({ reads: [ago(HOUR_MS)], writes: [ago(MINUTE_MS)] })
    expect(record(state, CONTACTED, "write")).toEqual({ ...state, writes: [ago(MINUTE_MS), NOW] })
  })

  test("a call that did not contact Substack counts for nothing", () => {
    const state = pacingState({ reads: [ago(MINUTE_MS)], writes: [ago(MINUTE_MS)] })
    expect(record(state, { contacted: false })).toEqual(state)
    expect(record(state, { contacted: false }, "write")).toEqual(state)
  })

  test("entries a day old or more are dropped first, younger ones kept", () => {
    const state = pacingState({
      reads: [ago(3 * DAY_MS), ago(DAY_MS), ago(DAY_MS - 1)],
      writes: [ago(2 * DAY_MS), ago(DAY_MS - 1)],
    })
    expect(record(state, { contacted: false })).toEqual({
      ...state,
      reads: [ago(DAY_MS - 1)],
      writes: [ago(DAY_MS - 1)],
    })
    expect(record(state, CONTACTED).reads).toEqual([ago(DAY_MS - 1), NOW])
  })
})

describe("recorded: the session's verdict", () => {
  test("a refused session is remembered with its fingerprint, Substack's words and the time", () => {
    const state = record(pacingState(), { contacted: true, session: { active: false, error: "suspended" } })
    expect(state.refused).toEqual({ fingerprint: FINGERPRINT, error: "suspended", at: NOW_ISO })
  })

  test("a newer refusal replaces the stored one", () => {
    const old = { fingerprint: OTHER_FINGERPRINT, error: "old", at: iso(ago(HOUR_MS)) }
    const state = record(pacingState({ refused: old }), { contacted: true, session: { active: false, error: "new" } })
    expect(state.refused).toEqual({ fingerprint: FINGERPRINT, error: "new", at: NOW_ISO })
  })

  test("a live session clears a refusal, whatever fingerprint it was stored for", () => {
    const refused = { fingerprint: OTHER_FINGERPRINT, error: "old", at: iso(ago(HOUR_MS)) }
    expect(record(pacingState({ refused }), { contacted: true, session: { active: true } }).refused).toBeNull()
    expect(
      record(pacingState({ refused: { ...refused, fingerprint: FINGERPRINT } }), {
        contacted: true,
        session: { active: true },
      }).refused,
    ).toBeNull()
  })

  test("no verdict leaves the refusal as it was", () => {
    const refused = { fingerprint: OTHER_FINGERPRINT, error: null, at: iso(ago(HOUR_MS)) }
    expect(record(pacingState({ refused }), CONTACTED).refused).toEqual(refused)
    expect(record(pacingState(), CONTACTED).refused).toBeNull()
  })
})

describe("recorded: Substack's rate limit", () => {
  const SOON = NOW + 10 * MINUTE_MS
  const LATER = NOW + 30 * MINUTE_MS

  test("a rate limit that Substack gave is stored as an ISO time", () => {
    expect(record(pacingState(), { contacted: true, rateLimitedUntil: SOON }).rate_limited_until).toBe(iso(SOON))
  })

  test("a stored one still running stays when none is given", () => {
    const state = pacingState({ rate_limited_until: iso(LATER) })
    expect(record(state, CONTACTED).rate_limited_until).toBe(iso(LATER))
  })

  test("a stored one that has passed, or ends now, is cleared when none is given", () => {
    expect(record(pacingState({ rate_limited_until: iso(NOW - 1) }), CONTACTED).rate_limited_until).toBeNull()
    expect(record(pacingState({ rate_limited_until: iso(NOW) }), CONTACTED).rate_limited_until).toBeNull()
  })

  test("a later one extends the stored one", () => {
    const state = pacingState({ rate_limited_until: iso(SOON) })
    expect(record(state, { contacted: true, rateLimitedUntil: LATER }).rate_limited_until).toBe(iso(LATER))
  })

  test("an earlier one never shortens the stored one", () => {
    const state = pacingState({ rate_limited_until: iso(LATER) })
    expect(record(state, { contacted: true, rateLimitedUntil: SOON }).rate_limited_until).toBe(iso(LATER))
  })

  test("one that is given replaces a stored one that has passed", () => {
    const state = pacingState({ rate_limited_until: iso(NOW - HOUR_MS) })
    expect(record(state, { contacted: true, rateLimitedUntil: SOON }).rate_limited_until).toBe(iso(SOON))
  })

  test("a given time that is not finite is taken as none given", () => {
    expect(record(pacingState(), { contacted: true, rateLimitedUntil: NaN }).rate_limited_until).toBeNull()
  })
})

describe("recorded: independence and purity", () => {
  test("a refusal and a rate limit never touch each other", () => {
    const refused = { fingerprint: FINGERPRINT, error: null, at: iso(ago(HOUR_MS)) }
    const limited = pacingState({ refused, rate_limited_until: iso(NOW + HOUR_MS) })
    expect(record(limited, { contacted: true, rateLimitedUntil: NOW + 2 * HOUR_MS }).refused).toEqual(refused)
    expect(record(limited, { contacted: true, session: { active: true } }).rate_limited_until).toBe(iso(NOW + HOUR_MS))
    const live = record(limited, { contacted: true, session: { active: false, error: "x" } })
    expect(live.rate_limited_until).toBe(iso(NOW + HOUR_MS))
  })

  test("the input state is not mutated", () => {
    const reads = [ago(3 * DAY_MS), ago(MINUTE_MS)]
    const writes = [ago(MINUTE_MS)]
    const refused = { fingerprint: OTHER_FINGERPRINT, error: "e", at: iso(ago(HOUR_MS)) }
    const state = pacingState({ reads, writes, refused, rate_limited_until: iso(NOW - 1) })
    const snapshot = structuredClone(state)
    const next = record(state, { contacted: true, session: { active: true }, rateLimitedUntil: NOW + HOUR_MS })
    expect(state).toEqual(snapshot)
    expect(next).not.toBe(state)
    expect(next.reads).not.toBe(reads)
    expect(reads).toEqual([ago(3 * DAY_MS), ago(MINUTE_MS)])
  })
})
