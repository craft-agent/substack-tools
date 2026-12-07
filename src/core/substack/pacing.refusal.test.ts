import { describe, expect, test } from "bun:test"
import { DAY_MS, HOUR_MS, refusal, type CallKind } from "./pacing"
import { MINUTE_MS, NOW, SETTINGS, ago, iso, pacingState } from "./pacing.testing"
import type { PacingState } from "./pacing-state"

const FINGERPRINT = "fp-a"
const OTHER_FINGERPRINT = "fp-b"
const REFUSED_AT = "2026-03-01T09:00:00.000Z"
const LIMITED_UNTIL = iso(NOW + 10 * MINUTE_MS)

const REFUSED = { fingerprint: FINGERPRINT, error: "session expired", at: REFUSED_AT }

function check(state: PacingState, kind: CallKind = "read", fingerprint = FINGERPRINT) {
  return refusal(state, SETTINGS, kind, fingerprint, NOW)
}

describe("refusal: nothing in the way", () => {
  test("a call may be made from the empty state, and below every cap", () => {
    expect(check(pacingState())).toBeUndefined()
    expect(check(pacingState(), "write")).toBeUndefined()
    const below = pacingState({ reads: [ago(MINUTE_MS), ago(2 * MINUTE_MS)], writes: [ago(MINUTE_MS)] })
    expect(check(below)).toBeUndefined()
    expect(check(below, "write")).toBeUndefined()
  })
})

describe("refusal: a refused session", () => {
  test("blocks the same fingerprint as unauthenticated, with what Substack said", () => {
    const error = check(pacingState({ refused: REFUSED }))
    expect(error).toMatchObject({ code: "unauthenticated", details: { reason: "refused", refused_at: REFUSED_AT } })
    expect(error?.message).toContain("session expired")
    expect(error?.message).toContain(REFUSED_AT)
    expect(error?.message).toContain("Nothing is sent until new cookies are stored")
  })

  test("blocks a write alike, and says nothing of an error text it does not have", () => {
    const error = check(pacingState({ refused: { ...REFUSED, error: null } }), "write")
    expect(error?.code).toBe("unauthenticated")
    expect(error?.message).not.toContain("It said")
  })

  test("never blocks a different fingerprint: new cookies lift it at once", () => {
    expect(check(pacingState({ refused: REFUSED }), "read", OTHER_FINGERPRINT)).toBeUndefined()
    expect(check(pacingState({ refused: REFUSED }), "write", OTHER_FINGERPRINT)).toBeUndefined()
  })
})

describe("refusal: Substack's rate limit", () => {
  test("blocks reads and writes alike, whatever the fingerprint, with the stored time", () => {
    const state = pacingState({ rate_limited_until: LIMITED_UNTIL })
    for (const kind of ["read", "write"] as const) {
      for (const fingerprint of [FINGERPRINT, OTHER_FINGERPRINT]) {
        const error = check(state, kind, fingerprint)
        expect(error).toMatchObject({ code: "rate_limited", details: { reason: "substack", retry_at: LIMITED_UNTIL } })
        expect(error?.message).toContain(LIMITED_UNTIL)
        expect(error?.message).toContain("Nothing was sent")
      }
    }
  })

  test("does not block once it has passed, nor at the very moment it ends", () => {
    expect(check(pacingState({ rate_limited_until: iso(NOW - 1) }))).toBeUndefined()
    expect(check(pacingState({ rate_limited_until: iso(NOW) }))).toBeUndefined()
    expect(check(pacingState({ rate_limited_until: iso(NOW + 1) }))?.code).toBe("rate_limited")
  })
})

describe("refusal: the caps on reads", () => {
  test("the hourly cap is reached with exactly its limit of reads, and retry_at is when the oldest expires", () => {
    const state = pacingState({ reads: [ago(50 * MINUTE_MS), ago(20 * MINUTE_MS), ago(MINUTE_MS)] })
    const error = check(state)
    expect(error).toMatchObject({
      code: "rate_limited",
      details: { reason: "reads_per_hour", retry_at: iso(ago(50 * MINUTE_MS) + HOUR_MS), limit: 3, used: 3 },
    })
    expect(error?.message).toContain(iso(ago(50 * MINUTE_MS) + HOUR_MS))
    expect(error?.message).toContain("Nothing was sent")
  })

  test("a read that has just left the hour does not count towards it", () => {
    expect(check(pacingState({ reads: [ago(HOUR_MS), ago(20 * MINUTE_MS), ago(MINUTE_MS)] }))).toBeUndefined()
  })

  test("the daily cap, with few reads in the last hour, retries when the oldest leaves the day", () => {
    const reads = [ago(20 * HOUR_MS), ago(15 * HOUR_MS), ago(10 * HOUR_MS), ago(5 * HOUR_MS), ago(2 * HOUR_MS)]
    expect(check(pacingState({ reads }))).toMatchObject({
      code: "rate_limited",
      details: { reason: "reads_per_day", retry_at: iso(reads[0]! + DAY_MS), limit: 5, used: 5 },
    })
  })

  test("the hourly cap is reported before the daily one", () => {
    const reads = [ago(4 * HOUR_MS), ago(3 * HOUR_MS), ago(30 * MINUTE_MS), ago(20 * MINUTE_MS), ago(10 * MINUTE_MS)]
    expect(check(pacingState({ reads }))).toMatchObject({ details: { reason: "reads_per_hour", used: 3 } })
  })

  test("retry_at is the moment usage drops below a cap that was lowered under the current usage", () => {
    const reads = [
      ago(55 * MINUTE_MS),
      ago(45 * MINUTE_MS),
      ago(35 * MINUTE_MS),
      ago(25 * MINUTE_MS),
      ago(5 * MINUTE_MS),
    ]
    const error = refusal(pacingState({ reads }), { ...SETTINGS, readsPerHour: 3 }, "read", FINGERPRINT, NOW)
    // Five in the hour, cap 3: the 3rd oldest must expire for two to remain.
    expect(error?.details).toEqual({ reason: "reads_per_hour", retry_at: iso(reads[2]! + HOUR_MS), limit: 3, used: 5 })
  })

  test("the same for the daily cap, from reads that are not in order", () => {
    const sorted = [ago(23 * HOUR_MS), ago(21 * HOUR_MS), ago(19 * HOUR_MS), ago(17 * HOUR_MS), ago(15 * HOUR_MS)]
    const reads = [sorted[3]!, sorted[0]!, sorted[4]!, sorted[2]!, sorted[1]!]
    const settings = { ...SETTINGS, readsPerHour: 10, readsPerDay: 3 }
    const error = refusal(pacingState({ reads }), settings, "read", FINGERPRINT, NOW)
    expect(error?.details).toEqual({ reason: "reads_per_day", retry_at: iso(sorted[2]! + DAY_MS), limit: 3, used: 5 })
  })

  test("a read ignores the writes' cap", () => {
    expect(check(pacingState({ writes: [ago(MINUTE_MS), ago(2 * MINUTE_MS), ago(3 * MINUTE_MS)] }))).toBeUndefined()
  })
})

describe("refusal: the cap on writes", () => {
  test("is reached with exactly its limit of writes in the day", () => {
    const writes = [ago(10 * HOUR_MS), ago(HOUR_MS)]
    expect(check(pacingState({ writes }), "write")).toMatchObject({
      code: "rate_limited",
      details: { reason: "writes_per_day", retry_at: iso(writes[0]! + DAY_MS), limit: 2, used: 2 },
    })
  })

  test("a write a day old does not count", () => {
    expect(check(pacingState({ writes: [ago(DAY_MS), ago(HOUR_MS)] }), "write")).toBeUndefined()
  })

  test("a write ignores the reads' caps", () => {
    const reads = [ago(MINUTE_MS), ago(2 * MINUTE_MS), ago(3 * MINUTE_MS), ago(4 * MINUTE_MS), ago(5 * MINUTE_MS)]
    expect(check(pacingState({ reads }), "write")).toBeUndefined()
  })
})

describe("refusal: the order of the rules", () => {
  const capped = { reads: [ago(MINUTE_MS), ago(2 * MINUTE_MS), ago(3 * MINUTE_MS)] }

  test("a refusal beats a rate limit, which beats a cap", () => {
    const all = pacingState({ ...capped, refused: REFUSED, rate_limited_until: LIMITED_UNTIL })
    expect(check(all)?.code).toBe("unauthenticated")
    expect(check({ ...all, refused: null })).toMatchObject({ code: "rate_limited", details: { reason: "substack" } })
    expect(check({ ...all, refused: null, rate_limited_until: null })).toMatchObject({
      details: { reason: "reads_per_hour" },
    })
  })

  test("a refusal for other cookies does not hide the rate limit", () => {
    const state = pacingState({ refused: REFUSED, rate_limited_until: LIMITED_UNTIL })
    expect(check(state, "read", OTHER_FINGERPRINT)).toMatchObject({ details: { reason: "substack" } })
  })
})
