import { randomBytes } from "node:crypto"
import { join } from "node:path"
import { isToolError, ToolError } from "../errors"
import type { LabelPaths } from "./labels"
import { pruneOutbox, removeCopies, removeTree } from "./outbox-clean"
import {
  isDraftId,
  isName,
  isPublicationHost,
  isUnsettled,
  LEDGER_FILE,
  LEDGER_VERSION,
  ledgerText,
  type Ledger,
  type LedgerStep,
  type StepStatus,
} from "./outbox-ledger"
import { listUnsettledWrites, type UnsettledWrite } from "./outbox-read"
import { ensurePrivateDir } from "./private-dir"
import { writePrivateFile } from "./private-file"

export type { StepStatus }

/** Bytes of randomness in the name of a write's directory. */
const ID_BYTES = 16

/** One write as its ledger names it: nothing of a title, a body or a file. */
export type WriteMeta = {
  /** The tool's id. */
  tool: string
  /** The publication's Substack host, `<subdomain>.substack.com`; absent while the write has no publication (a Note). */
  publication?: string
  /** The draft the write changes; absent while there is none (a create). */
  draft?: number
}

export type StepOptions = {
  /**
   * Whether this step is the write itself (true), or one whose loss alone changes nothing a
   * reader of the account could see (false: an image upload no draft points at yet).
   */
  decisive: boolean
}

export type WriteEntry = {
  /** The private directory of this write, for the copies a tool keeps beside the ledger. */
  readonly dir: string
  /**
   * Runs one step that changes the account. The ledger says `sending` (written and synced)
   * before `send` is called. Then: `send` resolves -> `done`, and its value is returned;
   * it rejects with a `ToolError` of code `uncertain` -> `uncertain`; with any other
   * `ToolError` -> `not_done`; with anything else (an abort, a bug) the step stays
   * `sending`. The rejection is rethrown unchanged in every case. A failure to write
   * `sending` rejects before `send` is called; a failure to record how the step ended
   * never replaces `send`'s own result or error.
   */
  step<T>(name: string, options: StepOptions, send: () => Promise<T>): Promise<T>
  /**
   * Ends the write. When no decisive step is `sending` or `uncertain`, the whole directory
   * is removed. Otherwise the ledger stays and everything else in the directory is removed.
   * Never throws: what cannot be removed is left for the next `begin`.
   */
  close(): Promise<void>
}

export type Outbox = {
  /**
   * Starts the ledger of one write. Called under the label's call lock, so no other write of
   * the label is in progress: it first prunes what earlier writes left (see `pruneOutbox`).
   */
  begin(meta: WriteMeta): Promise<WriteEntry>
  /** The writes of the label whose outcome is unknown now, newest first (see `listUnsettledWrites`). Reads only: nothing is locked, created or changed. */
  unsettled(): Promise<UnsettledWrite[]>
}

/** A name, host or id that is not what the ledger takes is a bug of the tool; the value is never echoed. */
function invalid(what: string): ToolError {
  return new ToolError("internal_error", `The write's ${what} is not valid; nothing was written.`)
}

function checkMeta(meta: WriteMeta): void {
  if (!isName(meta.tool)) throw invalid("tool")
  if (meta.publication !== undefined && !isPublicationHost(meta.publication)) throw invalid("publication")
  if (meta.draft !== undefined && !isDraftId(meta.draft)) throw invalid("draft")
}

function checkStep(name: string, options: StepOptions): void {
  if (!isName(name)) throw invalid("step name")
  if (typeof options?.decisive !== "boolean") throw invalid("step options")
}

/** `ms` as the ISO 8601 text of the ledger; `internal_error` when the clock gives no time. */
function timestamp(ms: number): string {
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) throw new ToolError("internal_error", "The runtime clock is invalid.")
  return date.toISOString()
}

/** The ledger could not be stored; names no path, since the state directory is not the caller's to learn. */
function ledgerFailure(what: string, cause: unknown): ToolError {
  return new ToolError("internal_error", `The write's ledger could not be ${what}.`, { cause })
}

/** How a step that threw ended, or `undefined` when it is not known (an abort, a bug). */
function endingOf(error: unknown): StepStatus | undefined {
  if (!isToolError(error)) return undefined
  return error.code === "uncertain" ? "uncertain" : "not_done"
}

function writeEntry(dir: string, ledger: Ledger, now: () => number): WriteEntry {
  const ledgerPath = join(dir, LEDGER_FILE)
  // Every change of the ledger goes through this queue, so the file always shows the latest state.
  let queue: Promise<unknown> = Promise.resolve()
  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const result = queue.then(task)
    queue = result.catch(() => {})
    return result
  }

  const recordSending = (step: LedgerStep): Promise<void> =>
    exclusive(async () => {
      ledger.steps.push(step)
      try {
        await writePrivateFile(ledgerPath, ledgerText(ledger))
      } catch (error) {
        ledger.steps.pop()
        throw ledgerFailure("updated, so the step was not sent", error)
      }
    })

  const recordEnding = (step: LedgerStep, status: StepStatus): Promise<void> =>
    exclusive(async () => {
      step.status = status
      await writePrivateFile(ledgerPath, ledgerText(ledger)).catch(() => {})
    })

  return {
    dir,
    async step<T>(name: string, options: StepOptions, send: () => Promise<T>): Promise<T> {
      checkStep(name, options)
      const step: LedgerStep = { step: name, decisive: options.decisive, at: timestamp(now()), status: "sending" }
      await recordSending(step)
      let value: T
      try {
        value = await send()
      } catch (error) {
        const status = endingOf(error)
        if (status !== undefined) await recordEnding(step, status)
        throw error
      }
      await recordEnding(step, "done")
      return value
    },
    async close() {
      try {
        await exclusive(() => (isUnsettled(ledger) ? removeCopies(dir) : removeTree(dir)))
      } catch {
        // What cannot be removed is left for the next `begin`.
      }
    },
  }
}

/** The outbox of the label `paths` names; `now` is the clock, epoch ms. Nothing is created until `begin`. */
export function openOutbox(paths: LabelPaths, now: () => number): Outbox {
  return {
    async begin(meta) {
      checkMeta(meta)
      const time = now()
      const ledger: Ledger = {
        version: LEDGER_VERSION,
        tool: meta.tool,
        publication: meta.publication ?? null,
        draft: meta.draft ?? null,
        started: timestamp(time),
        steps: [],
      }
      const dir = join(paths.outbox, randomBytes(ID_BYTES).toString("hex"))
      try {
        await ensurePrivateDir(paths.outbox)
        await pruneOutbox(paths.outbox, time)
        await ensurePrivateDir(dir)
        await writePrivateFile(join(dir, LEDGER_FILE), ledgerText(ledger))
      } catch (error) {
        await removeTree(dir).catch(() => {})
        throw ledgerFailure("created", error)
      }
      return writeEntry(dir, ledger, now)
    },
    unsettled: () => listUnsettledWrites(paths, now()),
  }
}
