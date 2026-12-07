import { describe, expect, test } from "bun:test"
import {
  DAY_MS,
  DEFAULT_CALL_GAP_SECONDS,
  DEFAULT_READS_PER_DAY,
  DEFAULT_READS_PER_HOUR,
  DEFAULT_WRITES_PER_DAY,
  HOUR_MS,
  gapWait,
  paceSettings,
  usage,
} from "./pacing"
import { NOW, SETTINGS, ago, pacingState } from "./pacing.testing"

describe("paceSettings", () => {
  test("takes the defaults when no option is given", () => {
    const defaults = {
      gapMs: DEFAULT_CALL_GAP_SECONDS * 1000,
      readsPerHour: DEFAULT_READS_PER_HOUR,
      readsPerDay: DEFAULT_READS_PER_DAY,
      writesPerDay: DEFAULT_WRITES_PER_DAY,
    }
    expect(paceSettings()).toEqual(defaults)
    expect(paceSettings({})).toEqual(defaults)
    expect(defaults).toEqual({ gapMs: 3000, readsPerHour: 60, readsPerDay: 300, writesPerDay: 20 })
  })

  test("each option overrides its own setting, the gap from seconds to milliseconds", () => {
    expect(paceSettings({ call_gap_seconds: 7 })).toMatchObject({ gapMs: 7000, readsPerHour: 60 })
    expect(paceSettings({ reads_per_hour: 10 })).toMatchObject({ readsPerHour: 10, readsPerDay: 300 })
    expect(paceSettings({ reads_per_day: 100 })).toMatchObject({ readsPerDay: 100, writesPerDay: 20 })
    expect(paceSettings({ writes_per_day: 5 })).toMatchObject({ writesPerDay: 5, gapMs: 3000 })
  })

  test("all four together", () => {
    const options = { call_gap_seconds: 1, reads_per_hour: 2, reads_per_day: 3, writes_per_day: 4 }
    expect(paceSettings(options)).toEqual({ gapMs: 1000, readsPerHour: 2, readsPerDay: 3, writesPerDay: 4 })
  })

  test("a value that is not a number is ignored", () => {
    const options = { call_gap_seconds: "9", reads_per_hour: true, reads_per_day: ["1"], writes_per_day: "x" }
    expect(paceSettings(options)).toEqual({ gapMs: 3000, readsPerHour: 60, readsPerDay: 300, writesPerDay: 20 })
    expect(paceSettings({ reads_per_hour: NaN, reads_per_day: Infinity })).toMatchObject({
      readsPerHour: 60,
      readsPerDay: 300,
    })
  })
})

describe("usage", () => {
  test("counts nothing in the empty state", () => {
    expect(usage(pacingState(), NOW)).toEqual({ reads_last_hour: 0, reads_last_day: 0, writes_last_day: 0 })
  })

  test("counts reads by hour and by day, and writes by day", () => {
    const state = pacingState({
      reads: [ago(2 * DAY_MS), ago(5 * HOUR_MS), ago(30 * 60_000), ago(1000)],
      writes: [ago(2 * DAY_MS), ago(6 * HOUR_MS), ago(10)],
    })
    expect(usage(state, NOW)).toEqual({ reads_last_hour: 2, reads_last_day: 3, writes_last_day: 2 })
  })

  test("an entry exactly an hour old does not count, one a millisecond younger does", () => {
    expect(usage(pacingState({ reads: [ago(HOUR_MS)] }), NOW).reads_last_hour).toBe(0)
    expect(usage(pacingState({ reads: [ago(HOUR_MS - 1)] }), NOW).reads_last_hour).toBe(1)
  })

  test("an entry exactly a day old does not count, one a millisecond younger does", () => {
    const old = usage(pacingState({ reads: [ago(DAY_MS)], writes: [ago(DAY_MS)] }), NOW)
    expect(old).toEqual({ reads_last_hour: 0, reads_last_day: 0, writes_last_day: 0 })
    const young = usage(pacingState({ reads: [ago(DAY_MS - 1)], writes: [ago(DAY_MS - 1)] }), NOW)
    expect(young).toEqual({ reads_last_hour: 0, reads_last_day: 1, writes_last_day: 1 })
  })
})

describe("gapWait", () => {
  test("is 0 when nothing was counted", () => {
    expect(gapWait(pacingState(), SETTINGS, NOW)).toBe(0)
  })

  test("waits what is left of the gap since the latest read", () => {
    expect(gapWait(pacingState({ reads: [ago(10_000), ago(1000)] }), SETTINGS, NOW)).toBe(2000)
  })

  test("counts a write as a call too, whichever is later", () => {
    expect(gapWait(pacingState({ writes: [ago(500)] }), SETTINGS, NOW)).toBe(2500)
    expect(gapWait(pacingState({ reads: [ago(2000)], writes: [ago(9000)] }), SETTINGS, NOW)).toBe(1000)
  })

  test("is never negative: 0 once the gap has passed, and when the last call is exactly a gap old", () => {
    expect(gapWait(pacingState({ reads: [ago(3000)] }), SETTINGS, NOW)).toBe(0)
    expect(gapWait(pacingState({ reads: [ago(60_000)] }), SETTINGS, NOW)).toBe(0)
  })
})
