import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, readdir, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { LEDGER_FILE, UNSETTLED_KEEP_MS } from "./outbox-ledger"
import { idOf, ledgerOf, ledgerStep, leftover, listOutbox, META, tempOutbox, type TempOutbox } from "./outbox.testing"
import { ago, iso } from "./pacing.testing"
import { ensurePrivateDir } from "./private-dir"

let temp: TempOutbox

beforeEach(async () => {
  temp = await tempOutbox()
  await ensurePrivateDir(temp.paths.outbox)
})
afterEach(() => temp.remove())

/** What `begin` leaves in the outbox besides the new write: the names that were there before. */
async function leftBy(begin: () => Promise<unknown>): Promise<string[]> {
  const before = new Set(await listOutbox(temp.paths))
  await begin()
  return (await listOutbox(temp.paths)).filter((name) => before.has(name))
}

const beginAgain = (): Promise<unknown> => temp.outbox.begin(META)

describe("begin prunes what earlier writes left", () => {
  test("removes a settled write with its copies", async () => {
    const dir = await leftover(temp.paths, idOf(1), ledgerOf([ledgerStep({ status: "done" })]))
    await writeFile(join(dir, "image.png"), "copy")
    expect(await leftBy(beginAgain)).toEqual([])
  })

  test("removes a write whose only unknown step is not decisive", async () => {
    await leftover(temp.paths, idOf(1), ledgerOf([ledgerStep({ decisive: false })]))
    expect(await leftBy(beginAgain)).toEqual([])
  })

  test("removes an unsettled ledger begun 30 days ago or more, and keeps one a moment younger", async () => {
    const steps = [ledgerStep()]
    await leftover(temp.paths, idOf(1), ledgerOf(steps, { started: iso(ago(UNSETTLED_KEEP_MS)) }))
    await leftover(temp.paths, idOf(2), ledgerOf(steps, { started: iso(ago(UNSETTLED_KEEP_MS - 1)) }))
    expect(await leftBy(beginAgain)).toEqual([idOf(2)])
  })

  test("removes malformed JSON, a mistyped ledger, a directory without a ledger and one with a bad name", async () => {
    const malformed = await leftover(temp.paths, idOf(1), ledgerOf([]))
    await writeFile(join(malformed, LEDGER_FILE), "{ not json")
    const mistyped = await leftover(temp.paths, idOf(2), ledgerOf([ledgerStep()]))
    await writeFile(join(mistyped, LEDGER_FILE), JSON.stringify({ ...ledgerOf([ledgerStep()]), draft: "7" }))
    await mkdir(join(temp.paths.outbox, idOf(3)))
    await leftover(temp.paths, "not-a-write-id", ledgerOf([ledgerStep()]))
    expect(await leftBy(beginAgain)).toEqual([])
  })

  test("removes a stray file", async () => {
    await writeFile(join(temp.paths.outbox, "stray"), "x")
    expect(await leftBy(beginAgain)).toEqual([])
  })

  test("removes a link to a directory outside the outbox and leaves the target alone", async () => {
    const outside = join(temp.paths.dir, "outside")
    await mkdir(outside)
    await writeFile(join(outside, "keep.txt"), "mine")
    await leftover(temp.paths, idOf(7), ledgerOf([ledgerStep()]))
    await writeFile(join(outside, LEDGER_FILE), JSON.stringify(ledgerOf([ledgerStep()])))
    await symlink(outside, join(temp.paths.outbox, idOf(8)))
    await symlink(outside, join(temp.paths.outbox, "named-link"))
    expect(await leftBy(beginAgain)).toEqual([idOf(7)])
    expect((await readdir(outside)).sort()).toEqual([LEDGER_FILE, "keep.txt"].sort())
  })

  test("keeps the ledger of a recent unsettled write and removes what is beside it", async () => {
    const outside = join(temp.paths.dir, "outside")
    await mkdir(outside)
    await writeFile(join(outside, "keep.txt"), "mine")
    const dir = await leftover(temp.paths, idOf(1), ledgerOf([ledgerStep()]))
    await writeFile(join(dir, "image.png"), "copy")
    await mkdir(join(dir, "copies"))
    await writeFile(join(dir, "copies", "two.png"), "copy")
    await symlink(outside, join(dir, "link"))
    expect(await leftBy(beginAgain)).toEqual([idOf(1)])
    expect(await readdir(dir)).toEqual([LEDGER_FILE])
    expect(existsSync(join(outside, "keep.txt"))).toBe(true)
  })

  test("keeps the ledger of a write left sending", async () => {
    await leftover(temp.paths, idOf(1), ledgerOf([ledgerStep({ status: "sending" })]))
    expect(await leftBy(beginAgain)).toEqual([idOf(1)])
  })

  test("leaves the new write alone", async () => {
    const entry = await temp.outbox.begin(META)
    expect(await listOutbox(temp.paths)).toEqual([entry.dir.slice(-32)])
  })

  test("does not stop a begin for an entry that is no write, and removes it", async () => {
    await leftover(temp.paths, idOf(1), ledgerOf([ledgerStep()]))
    await writeFile(join(temp.paths.outbox, idOf(2)), "a file named like a write")
    const entry = await temp.outbox.begin(META)
    const names = await listOutbox(temp.paths)
    expect(existsSync(entry.dir)).toBe(true)
    expect(names).toContain(idOf(1))
    expect(names).not.toContain(idOf(2))
  })
})
