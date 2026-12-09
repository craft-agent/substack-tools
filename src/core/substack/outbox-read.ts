import { readdir } from "node:fs/promises"
import { join } from "node:path"
import type { LabelPaths } from "./labels"
import { isMissingPath } from "./missing-path"
import { isKept, isWriteId, readLedger, type Ledger, type LedgerStep } from "./outbox-ledger"
import { WRITE_CALL_TIMEOUT_MS } from "./write-call-timeout"

/** How long a step that is being sent may be, before the call that sent it counts as ended without an answer. */
export const IN_PROGRESS_GRACE_MS = WRITE_CALL_TIMEOUT_MS

/** The most unsettled writes a read lists. */
export const MAX_UNSETTLED_SHOWN = 20

/** A write whose outcome is unknown, as the account read shows it. */
export type UnsettledWrite = {
  tool: string
  /** The publication's Substack host; null for a write that has none (a Note). */
  publication: string | null
  draft: number | null
  /** The decisive step whose outcome is unknown: the last one that is `uncertain` or `sending`. */
  step: string
  /** `uncertain`: the call said so. `unanswered`: the step was being sent and the call ended without settling it. */
  status: "uncertain" | "unanswered"
  /** ISO times: when the write began, and when that step was sent. */
  started: string
  at: string
}

/** Whether the outcome of `step` is unknown at `now`: the call said so, or it was sent so long ago that its call is over. */
function isOpen(step: LedgerStep, now: number): boolean {
  if (!step.decisive) return false
  if (step.status === "uncertain") return true
  return step.status === "sending" && now - Date.parse(step.at) >= IN_PROGRESS_GRACE_MS
}

/** What `ledger` leaves unknown at `now`; `undefined` when it is settled, or too old to be shown. */
function unsettledWrite(ledger: Ledger, now: number): UnsettledWrite | undefined {
  if (!isKept(ledger, now)) return undefined
  const open = ledger.steps.filter((step) => isOpen(step, now))
  const last = open[open.length - 1]
  if (last === undefined) return undefined
  return {
    tool: ledger.tool,
    publication: ledger.publication,
    draft: ledger.draft,
    step: last.step,
    status: last.status === "uncertain" ? "uncertain" : "unanswered",
    started: ledger.started,
    at: last.at,
  }
}

/**
 * Every unsettled write of a label at `now` (epoch ms), newest first by the time of the step. A ledger is skipped
 * when it is not valid, is older than `UNSETTLED_KEEP_MS` or has a decisive step still being sent within
 * `IN_PROGRESS_GRACE_MS` only. Nothing is locked, created or changed, and a link is never followed. A missing outbox
 * is no writes; an outbox that cannot be listed throws.
 */
export async function listUnsettledWrites(paths: LabelPaths, now: number): Promise<UnsettledWrite[]> {
  let entries
  try {
    entries = await readdir(paths.outbox, { withFileTypes: true })
  } catch (error) {
    if (isMissingPath(error)) return []
    throw error
  }
  const names = entries
    .filter((entry) => entry.isDirectory() && isWriteId(entry.name))
    .map((entry) => entry.name)
    .sort()
  const ledgers = await Promise.all(names.map((name) => readLedger(join(paths.outbox, name))))
  return ledgers
    .flatMap((ledger) => (ledger === undefined ? [] : (unsettledWrite(ledger, now) ?? [])))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

/** The unsettled writes of a label at `now` as `listUnsettledWrites` gives them, at most `MAX_UNSETTLED_SHOWN`; `total` counts them all. */
export async function readUnsettledWrites(
  paths: LabelPaths,
  now: number,
): Promise<{ writes: UnsettledWrite[]; total: number }> {
  const writes = await listUnsettledWrites(paths, now)
  return { writes: writes.slice(0, MAX_UNSETTLED_SHOWN), total: writes.length }
}
