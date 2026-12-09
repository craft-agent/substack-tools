import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { labelPaths, type LabelPaths } from "./labels"
import { openOutbox, type Outbox, type WriteEntry, type WriteMeta } from "./outbox"
import { LEDGER_FILE, LEDGER_VERSION, ledgerText, type Ledger, type LedgerStep } from "./outbox-ledger"
import { NOW } from "./pacing.testing"
import { ensurePrivateDir } from "./private-dir"
import { writePrivateFile } from "./private-file"

/** Fixtures the outbox tests share: a real outbox on a temporary state directory, and ledgers written by hand. */

/** The write the tests make: a made-up tool on a made-up publication. */
export const META = { tool: "draft_create", publication: "ann.substack.com" } satisfies WriteMeta

/** A step's name in the tests. */
export const STEP = "create_draft"

/** The options of a step that is the write itself. */
export const DECISIVE = { decisive: true }

/** The outbox of a label `default` on a fresh temporary state directory. */
export type TempOutbox = {
  outbox: Outbox
  paths: LabelPaths
  /** Removes the state directory. */
  remove(): Promise<void>
}

/** A real outbox over `labelPaths(stateDir, "default")` on a new temporary directory, read from `now` (the pacing tests' moment by default). */
export async function tempOutbox(now: () => number = () => NOW): Promise<TempOutbox> {
  const stateDir = await mkdtemp(join(tmpdir(), "substack-outbox-"))
  const paths = labelPaths(stateDir, "default")
  return { outbox: openOutbox(paths, now), paths, remove: () => rm(stateDir, { recursive: true, force: true }) }
}

/** The entries of the outbox, sorted. */
export async function listOutbox(paths: LabelPaths): Promise<string[]> {
  return (await readdir(paths.outbox)).sort()
}

/** Every path under `dir` with its size and modification time, to tell whether anything was created or changed. */
export async function treeOf(dir: string): Promise<string[]> {
  const entries = (await readdir(dir, { recursive: true })).sort()
  return Promise.all(
    entries.map(async (entry) => {
      const { size, mtimeMs } = await stat(join(dir, entry))
      return `${entry} ${size} ${mtimeMs}`
    }),
  )
}

/** The ledger of a write as stored. */
export async function storedLedger(entry: Pick<WriteEntry, "dir">): Promise<Ledger> {
  return JSON.parse(await readFile(join(entry.dir, LEDGER_FILE), "utf8"))
}

/** The permission bits of `path`. */
export async function modeOf(path: string): Promise<number> {
  return (await stat(path)).mode & 0o777
}

/** The step of a ledger written by hand: a decisive one that is `uncertain` at `NOW`, unless `parts` say otherwise. */
export function ledgerStep(parts: Partial<LedgerStep> = {}): LedgerStep {
  return { step: STEP, decisive: true, at: new Date(NOW).toISOString(), status: "uncertain", ...parts }
}

/** A ledger of `META` begun at `NOW` with `steps`; `parts` replace any field. */
export function ledgerOf(steps: LedgerStep[], parts: Partial<Ledger> = {}): Ledger {
  return {
    version: LEDGER_VERSION,
    tool: META.tool,
    publication: META.publication,
    draft: null,
    started: new Date(NOW).toISOString(),
    steps,
    ...parts,
  }
}

/** Writes `ledger` as a write directory named `id` of the outbox, as an earlier call would have left it, and returns the directory. */
export async function leftover(paths: LabelPaths, id: string, ledger: Ledger): Promise<string> {
  const dir = join(paths.outbox, id)
  await ensurePrivateDir(dir)
  await writePrivateFile(join(dir, LEDGER_FILE), ledgerText(ledger))
  return dir
}

/** A write id: 32 hex characters made from `n`. */
export function idOf(n: number): string {
  return n.toString(16).padStart(32, "0")
}
