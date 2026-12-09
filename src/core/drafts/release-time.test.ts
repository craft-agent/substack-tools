import { describe, expect, test } from "bun:test"
import { iso, MINUTE_MS, NOW } from "../substack/pacing.testing"
import { MAX_AHEAD_MS, MIN_AHEAD_MS, releaseTime } from "./release-time"
import { refusal } from "./update.testing"

/** The moment `ms` as a time with no fraction, in UTC. */
function at(ms: number): string {
  return iso(ms).replace(".000Z", "Z")
}

/** What a call refused for `value` says: the code and the reason, with the message. */
function refused(value: string, now = NOW) {
  const error = refusal(() => releaseTime(value, now))
  return { code: error.code, reason: error.details?.reason, message: error.message }
}

describe("the forms of a release time", () => {
  test("a time with an offset is the moment it names, in the forms it is sent and shown in", () => {
    expect(releaseTime("2026-03-05T09:30:00+02:00", NOW)).toEqual({
      ms: Date.parse("2026-03-05T07:30:00Z"),
      triggerAt: "2026-03-05T07:30:00+00:00",
      iso: "2026-03-05T07:30:00.000Z",
      utc: "2026-03-05 07:30",
      given: "2026-03-05 09:30 +02:00",
    })
  })

  test("a time in UTC has no form of its own, whether it is written with Z or a zero offset", () => {
    for (const value of ["2026-03-05T07:30:00Z", "2026-03-05T07:30:00+00:00", "2026-03-05T07:30:00-00:00"]) {
      expect(releaseTime(value, NOW)).toEqual({
        ms: Date.parse("2026-03-05T07:30:00Z"),
        triggerAt: "2026-03-05T07:30:00+00:00",
        iso: "2026-03-05T07:30:00.000Z",
        utc: "2026-03-05 07:30",
        given: null,
      })
    }
  })

  test("seconds are optional, and kept when given", () => {
    expect(releaseTime("2026-03-05T09:30+02:00", NOW).triggerAt).toBe("2026-03-05T07:30:00+00:00")
    expect(releaseTime("2026-03-05T09:30:45+02:00", NOW)).toMatchObject({
      triggerAt: "2026-03-05T07:30:45+00:00",
      iso: "2026-03-05T07:30:45.000Z",
      utc: "2026-03-05 07:30",
      given: "2026-03-05 09:30 +02:00",
    })
  })

  test.each(["2026-03-05T07:30:00.9Z", "2026-03-05T07:30:00.999Z", "2026-03-05T07:30:00.123456789Z"])(
    "a fraction of a second (%s) is dropped, so the moment is on a whole second",
    (value) => {
      const time = releaseTime(value, NOW)
      expect(time.ms % 1000).toBe(0)
      expect(time.iso).toBe("2026-03-05T07:30:00.000Z")
      expect(time.triggerAt).toBe("2026-03-05T07:30:00+00:00")
    },
  )

  test("T and Z are accepted in either case, and the value is trimmed", () => {
    expect(releaseTime("  2026-03-05t07:30:00z\n", NOW).iso).toBe("2026-03-05T07:30:00.000Z")
    expect(releaseTime("\t2026-03-05t09:30+02:00 ", NOW).iso).toBe("2026-03-05T07:30:00.000Z")
  })

  test.each([
    ["2026-03-05T01:00:00+09:00", "2026-03-04 16:00", "2026-03-05 01:00 +09:00"],
    ["2026-03-05T23:30:00-05:30", "2026-03-06 05:00", "2026-03-05 23:30 -05:30"],
    ["2026-03-05T00:00:00+14:00", "2026-03-04 10:00", "2026-03-05 00:00 +14:00"],
    ["2026-03-05T20:00:00-12:00", "2026-03-06 08:00", "2026-03-05 20:00 -12:00"],
    ["2026-04-01T00:15:00+23:59", "2026-03-31 00:16", "2026-04-01 00:15 +23:59"],
    ["2026-03-31T23:59:00-23:59", "2026-04-01 23:58", "2026-03-31 23:59 -23:59"],
  ])("%s crosses the date line to %s, and is shown as the call wrote it", (value, utc, given) => {
    expect(releaseTime(value, NOW)).toMatchObject({ utc, given })
  })

  test("a leap day is a time that exists, and the same day of another year is not", () => {
    const now = Date.parse("2028-01-15T00:00:00Z")
    expect(releaseTime("2028-02-29T10:00:00Z", now).iso).toBe("2028-02-29T10:00:00.000Z")
    expect(refused("2027-02-29T10:00:00Z", Date.parse("2027-01-15T00:00:00Z")).reason).toBe("at_format")
  })
})

describe("a release time that is refused", () => {
  test.each([
    ["nothing", ""],
    ["blank", "   "],
    ["words", "tomorrow at nine"],
    ["a date alone", "2026-03-05"],
    ["a space for the T", "2026-03-05 09:30Z"],
    ["a clock time alone", "09:30:00Z"],
    ["a date with two digits for the year", "26-03-05T09:30:00Z"],
    ["a date with one digit for the day", "2026-03-5T09:30:00Z"],
    ["an offset with no colon", "2026-03-05T09:30:00+0200"],
    ["an offset of hours alone", "2026-03-05T09:30:00+02"],
    ["a trailing text", "2026-03-05T09:30:00Z today"],
    ["a fraction with no digits", "2026-03-05T09:30:00.Z"],
    ["a fraction with no seconds", "2026-03-05T09:30.5Z"],
    ["a month that does not exist", "2026-13-05T09:30:00Z"],
    ["a month of 0", "2026-00-05T09:30:00Z"],
    ["a day of 0", "2026-03-00T09:30:00Z"],
    ["30 February", "2026-02-30T09:30:00Z"],
    ["31 April", "2026-04-31T09:30:00Z"],
    ["29 February of a year that is not a leap year", "2026-02-29T09:30:00Z"],
    ["hour 24", "2026-03-05T24:00:00Z"],
    ["minute 60", "2026-03-05T09:60:00Z"],
    ["second 60", "2026-03-05T09:30:60Z"],
    ["an offset of 24 hours", "2026-03-05T09:30:00+24:00"],
    ["an offset of 60 minutes", "2026-03-05T09:30:00+02:60"],
    ["a negative offset past 23:59", "2026-03-05T09:30:00-99:00"],
    ["a date that does not exist and no offset", "2026-02-30T09:30:00"],
  ])("%s is `at_format`", (_name, value) => {
    expect(refused(value)).toMatchObject({ code: "invalid_argument", reason: "at_format" })
  })

  test.each([
    ["minutes", "2026-03-05T09:30"],
    ["seconds", "2026-03-05T09:30:00"],
    ["a fraction", "2026-03-05T09:30:00.5"],
    ["a lowercase t", "2026-03-05t09:30:00"],
  ])("a well formed time with no offset (%s) is `at_offset`", (_name, value) => {
    expect(refused(value)).toMatchObject({ code: "invalid_argument", reason: "at_offset" })
  })

  test.each(["", "2026-03-05T09:30", "2026-02-30T09:30:00+02:00", "2026-03-05T09:30:00Z", "2026-03-05T09:30:00+02:00"])(
    "never echoes the value (%p), and shows a valid example instead",
    (value) => {
      const { message } = refused(value, Date.parse("2030-01-01T00:00:00Z"))
      if (value.length > 0) expect(message).not.toContain(value)
      expect(message).toContain("2030-01-15T09:30:00+01:00")
    },
  )

  test("each message names the argument and says what to do about it", () => {
    expect(refused("2026-03-05T09:30").message).toContain("no UTC offset")
    expect(refused("nonsense").message).toContain("not a time that exists")
    expect(refused(at(NOW + MIN_AHEAD_MS - 1000)).message).toContain("less than 5 minutes from now")
    expect(refused(at(NOW + MAX_AHEAD_MS + 1000)).message).toContain("more than 365 days from now")
  })
})

describe("the window a release time must be in", () => {
  test("a time exactly five minutes ahead is allowed, and one second sooner is `at_too_soon`", () => {
    expect(releaseTime(at(NOW + MIN_AHEAD_MS), NOW).ms).toBe(NOW + MIN_AHEAD_MS)
    expect(refused(at(NOW + MIN_AHEAD_MS - 1000))).toMatchObject({ code: "invalid_argument", reason: "at_too_soon" })
  })

  test("a time exactly 365 days ahead is allowed, and one second later is `at_too_far`", () => {
    expect(releaseTime(at(NOW + MAX_AHEAD_MS), NOW).ms).toBe(NOW + MAX_AHEAD_MS)
    expect(refused(at(NOW + MAX_AHEAD_MS + 1000))).toMatchObject({ code: "invalid_argument", reason: "at_too_far" })
  })

  test("a moment in the past, or now, is `at_too_soon`", () => {
    for (const value of [at(NOW), at(NOW - MINUTE_MS), "2020-01-01T00:00:00Z", "0050-01-01T00:00:00Z"]) {
      expect(refused(value).reason).toBe("at_too_soon")
    }
  })

  test("the window is measured from the clock given, down to the millisecond", () => {
    expect(refused(at(NOW + MIN_AHEAD_MS), NOW + 1).reason).toBe("at_too_soon")
    expect(refused(at(NOW + MAX_AHEAD_MS), NOW - 1).reason).toBe("at_too_far")
    expect(releaseTime(at(NOW + MIN_AHEAD_MS), NOW - 1).ms).toBe(NOW + MIN_AHEAD_MS)
  })

  test("the window is on the moment, not on how it is written: an offset moves a time into or out of it", () => {
    const edge = NOW + MIN_AHEAD_MS
    const written = (offset: string, hours: number) => `${iso(edge + hours * 60 * MINUTE_MS).slice(0, 19)}${offset}`
    expect(releaseTime(written("+05:00", 5), NOW).ms).toBe(edge)
    expect(refused(written("+06:00", 5)).reason).toBe("at_too_soon")
    expect(releaseTime(written("-03:00", -3), NOW).ms).toBe(edge)
  })

  test("a time that is too far, and no offset, is `at_offset` before it is `at_too_far`", () => {
    expect(refused("2090-01-01T00:00:00").reason).toBe("at_offset")
  })
})
