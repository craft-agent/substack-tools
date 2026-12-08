import { waitForCallLock, DEFAULT_LOCK_WAIT_MS } from "./call-lock"
import { createSubstackClient, READ_CALL_TIMEOUT_MS, type SubstackClient } from "./client"
import type { Cookies } from "./cookies"
import type { Lookup } from "./hosts"
import type { LabelPaths } from "./labels"
import { openOutbox, type Outbox } from "./outbox"
import { gapWait, recorded, refusal, type CallKind, type PaceSettings } from "./pacing"
import { readPacingState, writePacingState, type PacingState, type Refusal } from "./pacing-state"
import { abortableSleep, type Sleep } from "./sleep"
import type { Connect } from "./transport"

/** The time limit of a call that writes: longer than a read's, since a write may carry an upload. */
export const WRITE_CALL_TIMEOUT_MS = 150_000

/** What `pacedCall` needs. */
export type PacedCallOptions<T> = {
  paths: LabelPaths
  cookies: Cookies
  kind: CallKind
  settings: PaceSettings
  /** What the call does: every request it makes goes through this client; a call that writes keeps the ledger of its steps in the outbox. */
  run: (client: SubstackClient, outbox: Outbox) => Promise<T>
  /** The clock, epoch ms. */
  now: () => number
  signal?: AbortSignal
  /** Waits `ms`, rejecting with an `AbortError` when `signal` aborts; defaults to a timer. */
  sleep?: Sleep
  /** How long to wait for another call of the label to finish; defaults to `DEFAULT_LOCK_WAIT_MS`. */
  lockWaitMs?: number
  /** Replaced in tests. */
  connect?: Connect
  lookup?: Lookup
}

function sameRefusal(a: Refusal | null, b: Refusal | null): boolean {
  if (a === null || b === null) return a === b
  return a.fingerprint === b.fingerprint && a.error === b.error && a.at === b.at
}

/**
 * Stores what the call changed: nothing when it contacted nobody and learned
 * nothing. Dropping entries a day old is not a change worth a write.
 */
async function record(options: PacedCallOptions<unknown>, state: PacingState, client: SubstackClient): Promise<void> {
  const { paths, cookies, kind, now } = options
  const report = client.report()
  const next = recorded(state, kind, cookies.fingerprint, report, now())
  const changed =
    report.contacted ||
    report.session !== undefined ||
    report.rateLimitedUntil !== undefined ||
    !sameRefusal(state.refused, next.refused) ||
    state.rate_limited_until !== next.rate_limited_until
  if (changed) await writePacingState(paths, next)
}

async function underLock<T>(options: PacedCallOptions<T>, sleep: Sleep): Promise<T> {
  const { paths, cookies, kind, settings, run, now, signal, connect, lookup } = options
  const state = await readPacingState(paths)

  const refused = refusal(state, settings, kind, cookies.fingerprint, now())
  if (refused) throw refused

  const wait = gapWait(state, settings, now())
  if (wait > 0) {
    await sleep(wait, signal)
    signal?.throwIfAborted()
  }

  const timeoutMs = kind === "read" ? READ_CALL_TIMEOUT_MS : WRITE_CALL_TIMEOUT_MS
  const client = createSubstackClient({ cookies, now, deadline: now() + timeoutMs, signal, connect, lookup })

  let result: T
  try {
    result = await run(client, openOutbox(paths, now))
  } catch (error) {
    // What Substack said is what the caller must see; a state that cannot be kept is lost beside it.
    await record(options, state, client).catch(() => {})
    throw error
  }
  await record(options, state, client)
  return result
}

/**
 * One call for one account: under its lock, within its pacing, counted
 * afterwards. In order, the call waits for the label's lock (released however
 * it ends), refuses without a request while the label remembers a refusal of
 * these same cookies, while Substack's rate limit runs or past a cap, waits out
 * the gap since the last counted call (an abort there records nothing), then
 * gives `run` one client whose time limit starts after the gap, and the label's
 * outbox, which a call that writes opens one ledger in (`run` is under the lock,
 * so no other write of the label is in progress).
 *
 * Whatever `run` does, an abort included, is recorded when it changed
 * something. The call is counted when the client contacted, or may have
 * contacted, Substack: as a write only when `kind` is `write` and a request
 * that changes something was sent, otherwise as a read (a write call that only
 * read, or whose change never left, is a read). A verdict on the session or a
 * rate limit is remembered even when `run` then fails. `run`'s result and
 * errors are passed on untouched; when recording fails, `run`'s own error is
 * still the one thrown, and after a result the recording's error is: a call
 * that was made and not counted must not look like a success.
 */
export async function pacedCall<T>(options: PacedCallOptions<T>): Promise<T> {
  const { paths, now, signal, lockWaitMs = DEFAULT_LOCK_WAIT_MS, sleep = abortableSleep } = options
  const release = await waitForCallLock(paths.lock, { waitMs: lockWaitMs, signal, now, sleep })
  try {
    return await underLock(options, sleep)
  } finally {
    release()
  }
}
