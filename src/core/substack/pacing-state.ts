import { readFile } from "node:fs/promises"
import { ToolError } from "../errors"
import type { LabelPaths } from "./labels"
import { isMissingPath } from "./missing-path"
import { writePrivateFile } from "./private-file"

/** What Substack last refused: the fingerprint of the session, the reason it gave and when. */
export type Refusal = { fingerprint: string; error: string | null; at: string }

/** What a label remembers between calls. */
export type PacingState = {
  /** Epoch milliseconds of each counted read, ascending. */
  reads: readonly number[]
  /** Epoch milliseconds of each counted write, ascending. */
  writes: readonly number[]
  /** The session Substack refused, until its cookies change. */
  refused: Refusal | null
  /** When Substack's rate limit ends (ISO 8601 UTC), or null. */
  rate_limited_until: string | null
}

/** Nothing counted, nothing refused. */
export const EMPTY_PACING_STATE: PacingState = { reads: [], writes: [], refused: null, rate_limited_until: null }

/** The times in ascending order, as a new array. */
export function ascending(times: readonly number[]): number[] {
  return [...times].sort((a, b) => a - b)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isTimes(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((item) => typeof item === "number" && Number.isFinite(item))
}

function isRefusal(value: unknown): value is Refusal {
  return (
    isRecord(value) &&
    typeof value.fingerprint === "string" &&
    (typeof value.error === "string" || value.error === null) &&
    typeof value.at === "string"
  )
}

/** The state in `value`, with the keys it leaves out taken from the empty state; `undefined` when it is not a state. */
function parseState(value: unknown): PacingState | undefined {
  if (!isRecord(value)) return undefined
  const { reads = [], writes = [], refused = null, rate_limited_until: limitedUntil = null } = value
  if (!isTimes(reads) || !isTimes(writes)) return undefined
  if (refused !== null && !isRefusal(refused)) return undefined
  if (limitedUntil !== null && (typeof limitedUntil !== "string" || Number.isNaN(Date.parse(limitedUntil)))) {
    return undefined
  }
  return {
    reads,
    writes,
    refused: refused === null ? null : { fingerprint: refused.fingerprint, error: refused.error, at: refused.at },
    rate_limited_until: limitedUntil,
  }
}

function unreadable(path: string, reason: string, cause?: unknown): ToolError {
  return new ToolError(
    "internal_error",
    `The pacing state in ${path} cannot be read (${reason}). Repair the file or remove it; removing it forgets the calls counted and a refused session.`,
    { cause },
  )
}

/**
 * What the label remembers. A missing file is the empty state; a file that
 * cannot be read, is not JSON or is not a state fails as `internal_error`
 * naming it, since treating it as empty would lift the caps and forget a
 * refusal exactly when something is wrong. Unknown keys are ignored.
 */
export async function readPacingState(paths: LabelPaths): Promise<PacingState> {
  let text: string
  try {
    text = await readFile(paths.pacing, "utf8")
  } catch (error) {
    if (isMissingPath(error)) return EMPTY_PACING_STATE
    const code = (error as NodeJS.ErrnoException).code ?? "unknown error"
    throw unreadable(paths.pacing, `the file cannot be read: ${code}`, error)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw unreadable(paths.pacing, "it is not valid JSON", error)
  }
  const state = parseState(parsed)
  if (state === undefined) throw unreadable(paths.pacing, "it does not have the shape of a pacing state")
  return state
}

/** Writes the four keys of `state` as a private file, the times ascending; the caller drops what is older than a day. */
export async function writePacingState(paths: LabelPaths, state: PacingState): Promise<void> {
  const body: PacingState = {
    reads: ascending(state.reads),
    writes: ascending(state.writes),
    refused: state.refused,
    rate_limited_until: state.rate_limited_until,
  }
  await writePrivateFile(paths.pacing, `${JSON.stringify(body)}\n`)
}
