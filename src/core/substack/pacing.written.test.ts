import { describe, expect, test } from "bun:test"
import type { ClientReport } from "./client"
import { HOUR_MS, recorded, refusal, type CallKind } from "./pacing"
import { MINUTE_MS, NOW, SETTINGS, ago, pacingState } from "./pacing.testing"

const FINGERPRINT = "fp-a"

function record(kind: CallKind, report: ClientReport) {
  const state = pacingState({ reads: [ago(HOUR_MS)], writes: [ago(MINUTE_MS)] })
  return { state, next: recorded(state, kind, FINGERPRINT, report, NOW) }
}

describe("recorded: what a call is counted as", () => {
  test("a write call whose report says it wrote is counted as a write", () => {
    const { state, next } = record("write", { contacted: true, wrote: true })
    expect(next).toEqual({ ...state, writes: [ago(MINUTE_MS), NOW] })
  })

  test("a write call that wrote nothing is counted as a read", () => {
    const { state, next } = record("write", { contacted: true, wrote: false })
    expect(next).toEqual({ ...state, reads: [ago(HOUR_MS), NOW] })
  })

  test("a read call is always counted as a read", () => {
    for (const wrote of [false, true]) {
      const { state, next } = record("read", { contacted: true, wrote })
      expect(next).toEqual({ ...state, reads: [ago(HOUR_MS), NOW] })
    }
  })

  test("a call that contacted nobody is counted as nothing, whatever its kind", () => {
    for (const kind of ["read", "write"] as const) {
      const { state, next } = record(kind, { contacted: false, wrote: false })
      expect(next).toEqual(state)
    }
  })
})

describe("refusal for a write call", () => {
  test("is checked against the writes' cap and no read cap", () => {
    const reads = [ago(MINUTE_MS), ago(2 * MINUTE_MS), ago(3 * MINUTE_MS), ago(4 * MINUTE_MS), ago(5 * MINUTE_MS)]
    const full = pacingState({ reads })
    expect(refusal(full, SETTINGS, "write", FINGERPRINT, NOW)).toBeUndefined()
    expect(refusal(full, SETTINGS, "read", FINGERPRINT, NOW)?.details).toMatchObject({ reason: "reads_per_hour" })
    const writes = [ago(MINUTE_MS), ago(2 * MINUTE_MS)]
    expect(refusal(pacingState({ writes }), SETTINGS, "write", FINGERPRINT, NOW)?.details).toMatchObject({
      reason: "writes_per_day",
    })
  })
})
