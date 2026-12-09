import { ToolError } from "../errors"
import { DAY_MS } from "../substack/pacing"

const MINUTE_MS = 60_000

/** The soonest a release may be after now, in minutes and in ms. */
export const MIN_AHEAD_MINUTES = 5
export const MIN_AHEAD_MS = MIN_AHEAD_MINUTES * MINUTE_MS

/** The furthest a release may be after now, in days and in ms: a year. */
export const MAX_AHEAD_DAYS = 365
export const MAX_AHEAD_MS = MAX_AHEAD_DAYS * DAY_MS

/** What a release time shows of a valid `at`, to say how one is written. */
const EXAMPLE = "2030-01-15T09:30:00+01:00"

const MINUTES_PER_HOUR = 60
const LAST_HOUR = 23
const LAST_MINUTE = 59

/** How many characters of an ISO 8601 time make `YYYY-MM-DDTHH:MM:SS`, and where its date and its `HH:MM` are. */
const ISO_SECONDS_END = 19
const ISO_DATE_END = 10
const ISO_CLOCK_START = 11
const ISO_CLOCK_END = 16

/**
 * What a release time is written as: a date, `T`, a clock time with optional seconds and fraction, then `Z` or an
 * offset. The offset is optional here only so that a time without one is told apart from one that is not a time.
 */
const RELEASE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:(Z)|([+-])(\d{2}):(\d{2}))?$/i

/** A release time a call names: the moment, and the forms it is sent and shown in. */
export type ReleaseTime = {
  /** The moment, epoch ms, on a whole second. */
  ms: number
  /** What is sent: `YYYY-MM-DDTHH:MM:SS+00:00`. */
  triggerAt: string
  /** What a result gives: ISO 8601 in UTC as `Date.prototype.toISOString` writes it. */
  iso: string
  /** For a prompt, in UTC: `YYYY-MM-DD HH:MM`. */
  utc: string
  /** For a prompt, as the call wrote it: `YYYY-MM-DD HH:MM ±HH:MM`; null when its offset is zero. */
  given: string | null
}

/** The refusal of an `at` that is not a time: what is wrong, and how one is written. Its value is never echoed. */
function refused(reason: string, problem: string): ToolError {
  return new ToolError("invalid_argument", `${problem} Write it as \`${EXAMPLE}\`, with the person's own UTC offset.`, {
    details: { reason },
  })
}

/** The refusal of an `at` that is not a time that exists, in the form of one. */
function badFormat(): ToolError {
  return refused(
    "at_format",
    "`at` is not a time that exists, as `YYYY-MM-DDTHH:MM:SS` followed by `Z` or an offset such as `+09:00`.",
  )
}

/** The refusal of a time with no offset: it would mean a different moment on every machine. */
function badOffset(): ToolError {
  return refused(
    "at_offset",
    "`at` has no UTC offset, and a time without one means a different moment on every machine.",
  )
}

/** The refusal of a release too near now. */
function tooSoon(): ToolError {
  return refused(
    "at_too_soon",
    `\`at\` is less than ${MIN_AHEAD_MINUTES} minutes from now, so the release is not scheduled.`,
  )
}

/** The refusal of a release too far from now. */
function tooFar(): ToolError {
  return refused("at_too_far", `\`at\` is more than ${MAX_AHEAD_DAYS} days from now, so the release is not scheduled.`)
}

/** `n` as at least two digits. */
function twoDigits(n: number): string {
  return String(n).padStart(2, "0")
}

/**
 * The moment of a date and a clock time in UTC, as epoch ms, or null when one of them does not exist (30 February, hour
 * 24, minute 60, second 60). `Date.UTC` is not used: it reads years under 100 as 19xx.
 */
function moment(year: number, month: number, day: number, hour: number, minute: number, second: number): number | null {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(hour, minute, second, 0)
  const holds =
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
  return holds ? date.getTime() : null
}

/** The offset the match gives, in minutes east of UTC, or null when it has none; `badFormat` for one past 23:59. */
function offsetMinutes(
  zulu: string | undefined,
  sign: string | undefined,
  hours: string,
  minutes: string,
): number | null {
  if (zulu !== undefined) return 0
  if (sign === undefined) return null
  const hour = Number(hours)
  const minute = Number(minutes)
  if (hour > LAST_HOUR || minute > LAST_MINUTE) throw badFormat()
  return (sign === "-" ? -1 : 1) * (hour * MINUTES_PER_HOUR + minute)
}

/** An offset as `±HH:MM`. */
function offsetText(offset: number): string {
  const minutes = Math.abs(offset)
  return `${offset < 0 ? "-" : "+"}${twoDigits(Math.floor(minutes / MINUTES_PER_HOUR))}:${twoDigits(minutes % MINUTES_PER_HOUR)}`
}

/**
 * The time `at` names, checked against `now` (epoch ms). `at`, trimmed, is `YYYY-MM-DDTHH:MM`, with seconds and a
 * fraction as options, then `Z` or `±HH:MM`; a fraction of a second is dropped. `invalid_argument` with
 * `details.reason`: `at_format` for what is not a time that exists, `at_offset` for a time with no offset,
 * `at_too_soon` for one less than `MIN_AHEAD_MS` after `now` and `at_too_far` for one more than `MAX_AHEAD_MS` after
 * it; both edges of the window are allowed. The value is never echoed.
 */
export function releaseTime(at: string, now: number): ReleaseTime {
  const match = RELEASE_TIME.exec(at.trim())
  if (match === null) throw badFormat()
  const [, year, month, day, hour, minute, second = "0", zulu, sign, offsetHours = "0", offsetMins = "0"] = match
  const wall = moment(Number(year), Number(month), Number(day), Number(hour), Number(minute), Number(second))
  if (wall === null) throw badFormat()
  const offset = offsetMinutes(zulu, sign, offsetHours, offsetMins)
  if (offset === null) throw badOffset()

  const ms = wall - offset * MINUTE_MS
  if (ms - now < MIN_AHEAD_MS) throw tooSoon()
  if (ms - now > MAX_AHEAD_MS) throw tooFar()

  const iso = new Date(ms).toISOString()
  return {
    ms,
    triggerAt: `${iso.slice(0, ISO_SECONDS_END)}+00:00`,
    iso,
    utc: `${iso.slice(0, ISO_DATE_END)} ${iso.slice(ISO_CLOCK_START, ISO_CLOCK_END)}`,
    given: offset === 0 ? null : `${year}-${month}-${day} ${hour}:${minute} ${offsetText(offset)}`,
  }
}
