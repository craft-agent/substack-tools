import { cut } from "../describe"
import { isToolError } from "../errors"
import { cookieVariable, readCookies, type CookieSource } from "../substack/cookies"
import type { LabelPaths } from "../substack/labels"
import { maskText } from "../substack/mask"
import { readUnsettledWrites, type UnsettledWrite } from "../substack/outbox-read"
import { EMPTY_PACING_STATE, readPacingState, type PacingState, type Refusal } from "../substack/pacing-state"
import type { ToolRuntime } from "../runtime"
import type { CookieStatus } from "./schemas"

/** The most characters of Substack's own words a result keeps. */
export const MAX_REFUSED_ERROR_LENGTH = 200

/** What a label's cookies are like, read without contacting anything. */
export type CookieReport = {
  source: CookieSource | null
  status: CookieStatus
  /** The fingerprint of the cookies when they are available, else null; it never leaves the tool. */
  fingerprint: string | null
  /** What to mask in text that leaves the tool; empty when there are no usable cookies. */
  secrets: readonly string[]
}

/** What a label's pacing file holds, or the error that says why it cannot be read. */
export type PacingReport = { state: PacingState; error: Error | null }

const REASON_STATUS: Record<string, CookieStatus> = { missing: "missing", invalid: "invalid", unreadable: "unreadable" }

/** The cookie file is where a failure that names no source was looked for. */
const FALLBACK_SOURCE: CookieSource = "file"

function unusable(source: CookieSource | null, status: CookieStatus): CookieReport {
  return { source, status, fingerprint: null, secrets: [] }
}

/**
 * Where a label's cookies come from and whether they are usable, told by the
 * `details.reason` of what `readCookies` throws: `missing`, `invalid` or
 * `unreadable`. Any other failure reading the file counts as `unreadable`. The
 * values are never part of the report, only their fingerprint and what to
 * mask.
 */
export async function readCookieReport(runtime: ToolRuntime, paths: LabelPaths): Promise<CookieReport> {
  try {
    const cookies = await readCookies({
      paths,
      variable: cookieVariable(runtime.envPrefix, paths.label),
      env: runtime.env,
    })
    return { source: cookies.source, status: "available", fingerprint: cookies.fingerprint, secrets: cookies.secrets }
  } catch (error) {
    const details = isToolError(error) ? error.details : undefined
    const status = typeof details?.reason === "string" ? REASON_STATUS[details.reason] : undefined
    if (status === undefined) return unusable(FALLBACK_SOURCE, "unreadable")
    const source = details?.source
    return unusable(source === "variable" || source === "file" ? source : null, status)
  }
}

/** What the label remembers; a pacing file that cannot be read is reported, not thrown. */
export async function readPacingReport(paths: LabelPaths): Promise<PacingReport> {
  try {
    return { state: await readPacingState(paths), error: null }
  } catch (error) {
    return { state: EMPTY_PACING_STATE, error: error instanceof Error ? error : new Error(String(error)) }
  }
}

/** The writes of the label whose outcome is unknown at `now`; an outbox that cannot be read is reported as none, since it must not fail the read. */
export async function readUnsettledReport(
  paths: LabelPaths,
  now: number,
): Promise<{ writes: UnsettledWrite[]; total: number }> {
  try {
    return await readUnsettledWrites(paths, now)
  } catch {
    return { writes: [], total: 0 }
  }
}

/** The refusal Substack's verdict remembers, when it is the one of the current cookies. */
export function currentRefusal(pacing: PacingState, fingerprint: string | null): Refusal | null {
  return fingerprint !== null && pacing.refused?.fingerprint === fingerprint ? pacing.refused : null
}

/** When Substack's rate limit ends, in epoch milliseconds, while that lies after `now`; else null. */
export function rateLimitEnd(pacing: PacingState, now: number): number | null {
  const end = pacing.rate_limited_until === null ? NaN : Date.parse(pacing.rate_limited_until)
  return end > now ? end : null
}

/** Text from a refusal with the cookies' values masked, clipped to `MAX_REFUSED_ERROR_LENGTH` characters. */
export function refusalText(text: string, cookies: CookieReport): string {
  return cut(maskText(text, cookies.secrets), MAX_REFUSED_ERROR_LENGTH)
}
