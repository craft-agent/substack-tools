import { lstat, readFile } from "node:fs/promises"
import { join } from "node:path"
import { isRecord } from "../describe"
import { DAY_MS } from "./pacing"

/** The file in a write's directory that holds its ledger. */
export const LEDGER_FILE = "ledger.json"

/** The version of the ledger's shape. */
export const LEDGER_VERSION = 1

/** How long a write whose outcome is unknown stays in the outbox, and in the account read. */
export const UNSETTLED_KEEP_MS = 30 * DAY_MS

/** The most bytes of a ledger that are read back: far more than any write writes. */
const MAX_LEDGER_BYTES = 1024 * 1024

/** Lowercase hex characters in the name of a write's directory. */
const ID_PATTERN = /^[0-9a-f]{32}$/

/** The shape of a tool's id and of a step's name. */
const NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/

/** A publication's `<subdomain>.substack.com` host. */
const PUBLICATION_HOST_PATTERN = /^[a-z0-9][a-z0-9.-]{0,200}\.substack\.com$/

/** The keys of a ledger and of one of its steps, in the order they are written. */
const LEDGER_KEYS = ["version", "tool", "publication", "draft", "started", "steps"] as const
const STEP_KEYS = ["step", "decisive", "at", "status"] as const

/** How a step ended, or that it is being sent. */
export const STEP_STATUSES = ["sending", "done", "not_done", "uncertain"] as const
export type StepStatus = (typeof STEP_STATUSES)[number]

/** One step of a write as the ledger names it. `at` is when it was recorded as sending (ISO 8601 UTC). */
export type LedgerStep = { step: string; decisive: boolean; at: string; status: StepStatus }

/** A write's ledger as stored: nothing of a title, a body or a file. */
export type Ledger = {
  version: typeof LEDGER_VERSION
  tool: string
  /** The publication's Substack host; null for a write that has none (a Note). */
  publication: string | null
  draft: number | null
  started: string
  steps: LedgerStep[]
}

/** Whether `value` names a write's directory. */
export function isWriteId(value: string): boolean {
  return ID_PATTERN.test(value)
}

/** Whether `value` is a tool's id or a step's name. */
export function isName(value: unknown): value is string {
  return typeof value === "string" && NAME_PATTERN.test(value)
}

/** Whether `value` is the `<subdomain>.substack.com` host of a publication. */
export function isPublicationHost(value: unknown): value is string {
  return typeof value === "string" && PUBLICATION_HOST_PATTERN.test(value)
}

/** Whether `value` can be the id of a draft: a positive safe integer. */
export function isDraftId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
}

/** Whether `value` is a time as `Date#toISOString` writes it. */
export function isIsoTime(value: unknown): value is string {
  if (typeof value !== "string") return false
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString() === value
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => key in value)
}

function isStatus(value: unknown): value is StepStatus {
  return STEP_STATUSES.some((known) => known === value)
}

function parseStep(value: unknown): LedgerStep | undefined {
  if (!isRecord(value) || !hasExactKeys(value, STEP_KEYS)) return undefined
  const { step, decisive, at, status } = value
  if (!isName(step) || typeof decisive !== "boolean" || !isIsoTime(at) || !isStatus(status)) return undefined
  return { step, decisive, at, status }
}

/** The ledger in `text`; `undefined` unless it is JSON of exactly the ledger's shape, every name and time as it is checked on the way in. */
export function parseLedger(text: string): Ledger | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!isRecord(value) || !hasExactKeys(value, LEDGER_KEYS)) return undefined
  const { version, tool, publication, draft, started, steps } = value
  if (version !== LEDGER_VERSION || !isName(tool)) return undefined
  if (!(publication === null || isPublicationHost(publication))) return undefined
  if (!(draft === null || isDraftId(draft)) || !isIsoTime(started) || !Array.isArray(steps)) return undefined
  const parsed = steps.map(parseStep)
  if (parsed.some((step) => step === undefined)) return undefined
  return { version, tool, publication, draft, started, steps: parsed as LedgerStep[] }
}

/** The text a ledger is stored as. */
export function ledgerText(ledger: Ledger): string {
  return `${JSON.stringify(ledger)}\n`
}

/** The ledger in the write directory `dir`; `undefined` when there is none, it is not a regular file or it is not a valid ledger. Never throws. */
export async function readLedger(dir: string): Promise<Ledger | undefined> {
  const path = join(dir, LEDGER_FILE)
  try {
    const stats = await lstat(path)
    if (!stats.isFile() || stats.size > MAX_LEDGER_BYTES) return undefined
    return parseLedger(await readFile(path, "utf8"))
  } catch {
    return undefined
  }
}

/** Whether the ledger has a decisive step whose outcome is not known: `sending` or `uncertain`. */
export function isUnsettled(ledger: Ledger): boolean {
  return ledger.steps.some((step) => step.decisive && (step.status === "sending" || step.status === "uncertain"))
}

/** Whether the write began less than `UNSETTLED_KEEP_MS` before `now`. */
export function isKept(ledger: Ledger, now: number): boolean {
  return now - Date.parse(ledger.started) < UNSETTLED_KEEP_MS
}
