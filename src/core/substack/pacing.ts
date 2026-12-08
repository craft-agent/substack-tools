import { ToolError } from "../errors"
import type { ToolOptions } from "../tool"
import type { ClientReport } from "./client"
import { ascending, type PacingState } from "./pacing-state"

/** The gap between two calls, in seconds, when no setting says otherwise. */
export const DEFAULT_CALL_GAP_SECONDS = 3

/** The reads allowed in a rolling hour when no setting says otherwise. */
export const DEFAULT_READS_PER_HOUR = 60

/** The reads allowed in a rolling day when no setting says otherwise. */
export const DEFAULT_READS_PER_DAY = 300

/** The writes allowed in a rolling day when no setting says otherwise. */
export const DEFAULT_WRITES_PER_DAY = 20

/** The package options that set the pacing. */
export const PACE_OPTION_NAMES = {
  callGapSeconds: "call_gap_seconds",
  readsPerHour: "reads_per_hour",
  readsPerDay: "reads_per_day",
  writesPerDay: "writes_per_day",
} as const

/** One hour, in milliseconds. */
export const HOUR_MS = 3_600_000

/** One day, in milliseconds. */
export const DAY_MS = 24 * HOUR_MS

const MS_PER_SECOND = 1000

/** The gap between calls and the caps on them. */
export type PaceSettings = { gapMs: number; readsPerHour: number; readsPerDay: number; writesPerDay: number }

/**
 * What a call is: a read or a write, each with its own cap. A write is checked
 * against the writes' cap before it starts, and against no read cap. It is
 * counted as a write only when it sent a request that changes something;
 * otherwise it is counted as a read.
 */
export type CallKind = "read" | "write"

/** How many counted calls fall in each rolling window. */
export type Usage = { reads_last_hour: number; reads_last_day: number; writes_last_day: number }

/** One cap: the window it covers, the reason a call over it reports, and how its message names it. */
type Cap = { windowMs: number; reason: string; period: string; noun: string }

const READS_PER_HOUR: Cap = { windowMs: HOUR_MS, reason: "reads_per_hour", period: "this hour", noun: "reads" }
const READS_PER_DAY: Cap = { windowMs: DAY_MS, reason: "reads_per_day", period: "the last 24 hours", noun: "reads" }
const WRITES_PER_DAY: Cap = { windowMs: DAY_MS, reason: "writes_per_day", period: "the last 24 hours", noun: "writes" }

/** The pacing settings among the package's options; one that is absent or not a number takes its default. */
export function paceSettings(options?: ToolOptions): PaceSettings {
  const number = (name: string, fallback: number) => {
    const value = options?.[name]
    return typeof value === "number" && Number.isFinite(value) ? value : fallback
  }
  return {
    gapMs: number(PACE_OPTION_NAMES.callGapSeconds, DEFAULT_CALL_GAP_SECONDS) * MS_PER_SECOND,
    readsPerHour: number(PACE_OPTION_NAMES.readsPerHour, DEFAULT_READS_PER_HOUR),
    readsPerDay: number(PACE_OPTION_NAMES.readsPerDay, DEFAULT_READS_PER_DAY),
    writesPerDay: number(PACE_OPTION_NAMES.writesPerDay, DEFAULT_WRITES_PER_DAY),
  }
}

function within(times: readonly number[], now: number, windowMs: number): number[] {
  return times.filter((time) => now - time < windowMs)
}

/** How many counted calls fall in the last hour and the last day at `now`; one exactly that old is out. */
export function usage(state: PacingState, now: number): Usage {
  return {
    reads_last_hour: within(state.reads, now, HOUR_MS).length,
    reads_last_day: within(state.reads, now, DAY_MS).length,
    writes_last_day: within(state.writes, now, DAY_MS).length,
  }
}

/** The error for a call over `cap` at `now`, or `undefined` while `times` holds fewer than `limit` entries in its window. */
function overCap(times: readonly number[], limit: number, cap: Cap, now: number): ToolError | undefined {
  const inWindow = ascending(within(times, now, cap.windowMs))
  const used = inWindow.length
  if (used < limit) return undefined
  // Usage first drops below the cap once the (used - limit + 1) oldest entries have expired.
  const retryAt = new Date(inWindow[used - limit]! + cap.windowMs).toISOString()
  return new ToolError(
    "rate_limited",
    `This account has already made its ${limit} ${cap.noun} for ${cap.period}; try again at ${retryAt}. Nothing was sent to Substack.`,
    { details: { reason: cap.reason, retry_at: retryAt, limit, used } },
  )
}

/**
 * Why a call of `kind` may not be made at `now`, as the error to throw, or
 * `undefined` when it may; it contacts nothing. In order: Substack refused
 * this session (`unauthenticated`, `details.reason` `refused`; a refusal
 * stored for other cookies never blocks), Substack's rate limit runs
 * (`rate_limited`, `substack`), then a cap is reached (`reads_per_hour` and
 * `reads_per_day` for a read, `writes_per_day` for a write), each with
 * `details.retry_at`, `limit` and `used`.
 */
export function refusal(
  state: PacingState,
  settings: PaceSettings,
  kind: CallKind,
  fingerprint: string,
  now: number,
): ToolError | undefined {
  const { refused, rate_limited_until: limitedUntil } = state
  if (refused !== null && refused.fingerprint === fingerprint) {
    const said = refused.error === null ? "" : ` It said: ${refused.error}.`
    return new ToolError(
      "unauthenticated",
      `Substack refused this session's cookies at ${refused.at}.${said} Nothing is sent until new cookies are stored.`,
      { details: { reason: "refused", refused_at: refused.at } },
    )
  }

  if (limitedUntil !== null && Date.parse(limitedUntil) > now) {
    return new ToolError(
      "rate_limited",
      `Substack asked not to be called until ${limitedUntil}; try again then. Nothing was sent to Substack.`,
      { details: { reason: "substack", retry_at: limitedUntil } },
    )
  }

  if (kind === "write") return overCap(state.writes, settings.writesPerDay, WRITES_PER_DAY, now)
  return (
    overCap(state.reads, settings.readsPerHour, READS_PER_HOUR, now) ??
    overCap(state.reads, settings.readsPerDay, READS_PER_DAY, now)
  )
}

/** How long to wait before a call so the gap since the last counted call, read or write, is kept, in ms; 0 when none. */
export function gapWait(state: PacingState, settings: PaceSettings, now: number): number {
  const counted = [...state.reads, ...state.writes]
  if (counted.length === 0) return 0
  return Math.max(0, Math.max(...counted) + settings.gapMs - now)
}

/** The rate limit after a call: the later of what Substack said now and a stored one still running; a stored one that has passed is dropped. */
function recordedRateLimit(stored: string | null, said: number | undefined, now: number): string | null {
  const storedMs = stored === null ? NaN : Date.parse(stored)
  const running = storedMs > now ? stored : null
  if (said === undefined || !Number.isFinite(said)) return running
  if (running !== null && storedMs >= said) return running
  return new Date(said).toISOString()
}

/**
 * The state after a call of `kind` that `report` describes, as a new state:
 * entries a day old or more are dropped; the call is counted when the report
 * says Substack was contacted. It counts among the writes when `kind` is
 * `write` and the report says a request that changes something reached, or
 * may have reached, Substack (`wrote`); otherwise it counts among the reads,
 * so a write that only read or never sent its change costs no write. A
 * verdict on the session sets or clears the refusal (a live one clears it
 * whatever fingerprint it was stored for), and a rate limit is kept or
 * extended, never shortened. A refusal and a rate limit never touch each
 * other.
 */
export function recorded(
  state: PacingState,
  kind: CallKind,
  fingerprint: string,
  report: ClientReport,
  now: number,
): PacingState {
  const reads = within(state.reads, now, DAY_MS)
  const writes = within(state.writes, now, DAY_MS)
  if (report.contacted) (kind === "write" && report.wrote ? writes : reads).push(now)

  let { refused } = state
  if (report.session?.active === false) {
    refused = { fingerprint, error: report.session.error, at: new Date(now).toISOString() }
  } else if (report.session?.active === true) {
    refused = null
  }

  return {
    reads,
    writes,
    refused,
    rate_limited_until: recordedRateLimit(state.rate_limited_until, report.rateLimitedUntil, now),
  }
}
