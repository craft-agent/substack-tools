import { loginCommand } from "../substack/call"
import { refusal, type CallKind, type PaceSettings } from "../substack/pacing"
import type { PacingState } from "../substack/pacing-state"
import type { AccountRow, CookieStatus } from "./schemas"
import type { PacingReport } from "./state"

/** What decides an account's health, all of it read from files. */
export type HealthInput = {
  label: string
  cookies: CookieStatus
  /** Whether Substack refused the session the current cookies make. */
  refused: boolean
  pacing: PacingReport
  settings: PaceSettings
  now: number
  cli: string
  stateDir: string
}

/** How an account is judged: the reasons, the one next action and what to tell a person. */
export type Health = Pick<AccountRow, "health" | "reasons" | "action" | "hint" | "recovery_command">

/** One thing that holds a call back, and when it stops doing so. */
type Block = { reason: string; retryAt: string }

/** `details.reason` of the rate limit `refusal` reports, which this tool calls `rate_limited`. */
const SUBSTACK_LIMIT = "substack"

const RATE_LIMITED = "rate_limited"

/** `details.reason` of the cap on writes, the one limit that leaves reads open. */
const WRITES_PER_DAY = "writes_per_day"

const NO_CAP = Number.POSITIVE_INFINITY

/** What a person does about each way the cookies fail; a refused session reads like missing ones. */
const LOGIN_HINTS: Record<Exclude<CookieStatus, "available"> | "refused", string> = {
  missing: "No cookies are set or stored for this account; a person signs in with the recovery command.",
  invalid: "The cookies do not hold the session cookie; a person signs in again with fresh ones.",
  unreadable:
    "The cookie file cannot be used; fix its type and mode (a regular file of mode 600, not a link) or run the recovery command again.",
  refused: "Substack refused this session's cookies; a person signs in again with fresh ones.",
}

/**
 * What holds back a call at `now`, each with the moment `refusal` says it
 * ends, in the order a result lists them: Substack's rate limit, the hourly
 * and the daily cap on reads, then the daily cap on writes. Each is asked of
 * `refusal` alone, with the other limits lifted, so one that is reached is not
 * hidden behind another.
 */
function blocks(pacing: PacingState, settings: PaceSettings, now: number): Block[] {
  const open = { ...pacing, refused: null }
  const noLimit = { ...open, rate_limited_until: null }
  const uncapped = { readsPerHour: NO_CAP, readsPerDay: NO_CAP, writesPerDay: NO_CAP }
  const probes: [CallKind, PacingState, Partial<PaceSettings>][] = [
    ["read", open, {}],
    ["read", noLimit, { readsPerHour: settings.readsPerHour }],
    ["read", noLimit, { readsPerDay: settings.readsPerDay }],
    ["write", noLimit, { writesPerDay: settings.writesPerDay }],
  ]
  const found: Block[] = []
  for (const [kind, state, caps] of probes) {
    const details = refusal(state, { ...settings, ...uncapped, ...caps }, kind, "", now)?.details
    if (typeof details?.reason !== "string" || typeof details.retry_at !== "string") continue
    found.push({ reason: details.reason === SUBSTACK_LIMIT ? RATE_LIMITED : details.reason, retryAt: details.retry_at })
  }
  return found
}

/** The latest of the ISO 8601 moments given. */
function latest(moments: readonly string[]): string {
  return new Date(Math.max(...moments.map((moment) => Date.parse(moment)))).toISOString()
}

/**
 * Derives what an account needs. Every reason that applies is listed. The one
 * action follows a priority: cookies that are missing, invalid or unreadable,
 * or a refused session (`login`); a pacing file that cannot be read
 * (`repair_state`); a running rate limit or a reached cap on reads (`wait`).
 * A reached cap on writes alone leaves the account `ready` for reading.
 */
export function assessHealth(input: HealthInput): Health {
  const { cookies, pacing, settings, now } = input
  const held = pacing.error === null ? blocks(pacing.state, settings, now) : []
  const readHolds = held.filter((block) => block.reason !== WRITES_PER_DAY)
  const writeHold = held.find((block) => block.reason === WRITES_PER_DAY)

  const reasons: string[] = []
  if (cookies !== "available") reasons.push(`cookies_${cookies}`)
  if (input.refused) reasons.push("session_refused")
  if (pacing.error !== null) reasons.push("pacing_state_unreadable")
  reasons.push(...held.map((block) => block.reason))

  const none = { reasons, action: null, hint: null, recovery_command: null }
  if (cookies !== "available" || input.refused) {
    return {
      ...none,
      health: "action_needed",
      action: "login",
      hint: LOGIN_HINTS[cookies === "available" ? "refused" : cookies],
      recovery_command: loginCommand(input.cli, input.stateDir, input.label),
    }
  }
  if (pacing.error !== null) {
    return { ...none, health: "action_needed", action: "repair_state", hint: pacing.error.message }
  }
  if (readHolds.length > 0) {
    const until = latest(readHolds.map((block) => block.retryAt))
    return { ...none, health: "waiting", action: "wait", hint: `Reads wait until ${until}.` }
  }
  if (writeHold !== undefined) {
    return { ...none, health: "ready", hint: `Reads are open; writes wait until ${writeHold.retryAt}.` }
  }
  return { ...none, health: "ready" }
}
