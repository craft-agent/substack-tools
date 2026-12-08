import { lstat, readdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { isKept, isUnsettled, isWriteId, LEDGER_FILE, readLedger } from "./outbox-ledger"

/** Removes `path`, a link itself and never what it points at; a missing path is fine. */
export function removeTree(path: string): Promise<void> {
  return rm(path, { recursive: true, force: true })
}

/**
 * Removes everything in the directory `dir` but the ledger, leaving what cannot be removed. Nothing
 * is done when `dir` is not a real directory (a link is never followed). Never throws.
 */
export async function removeCopies(dir: string): Promise<void> {
  try {
    if (!(await lstat(dir)).isDirectory()) return
    const names = (await readdir(dir)).filter((name) => name !== LEDGER_FILE)
    await Promise.allSettled(names.map((name) => removeTree(join(dir, name))))
  } catch {
    // What cannot be removed is left for the next `begin`.
  }
}

/** Removes the entry `name` of the outbox, or keeps only the ledger of a write whose outcome is unknown and recent. */
async function pruneEntry(outbox: string, name: string, now: number): Promise<void> {
  const path = join(outbox, name)
  try {
    const stats = await lstat(path)
    const ledger = stats.isDirectory() && isWriteId(name) ? await readLedger(path) : undefined
    if (ledger !== undefined && isUnsettled(ledger) && isKept(ledger, now)) await removeCopies(path)
    else await removeTree(path)
  } catch {
    // What cannot be read or removed is skipped; the next `begin` tries again.
  }
}

/**
 * Cleans the outbox of what earlier writes left: the directory of a write whose outcome is unknown,
 * begun less than `UNSETTLED_KEEP_MS` ago, keeps its ledger and loses every other file; everything
 * else is removed (settled, older, malformed, not a directory, a link, which is removed itself).
 * Never throws.
 */
export async function pruneOutbox(outbox: string, now: number): Promise<void> {
  let names: string[]
  try {
    names = await readdir(outbox)
  } catch {
    return
  }
  await Promise.all(names.map((name) => pruneEntry(outbox, name, now)))
}
