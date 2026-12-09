import { afterEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { uncertain } from "./client-reply"
import { toolError } from "./client.testing"
import { IN_PROGRESS_GRACE_MS, listUnsettledWrites, MAX_UNSETTLED_SHOWN, readUnsettledWrites } from "./outbox-read"
import {
  DECISIVE,
  idOf,
  ledgerOf,
  ledgerStep,
  leftover,
  listOutbox,
  META,
  tempOutbox,
  treeOf,
  type TempOutbox,
} from "./outbox.testing"
import { ago, iso, MINUTE_MS, NOW } from "./pacing.testing"

const temps: TempOutbox[] = []

afterEach(async () => {
  await Promise.all(temps.splice(0).map((temp) => temp.remove()))
})

async function open(now: () => number = () => NOW): Promise<TempOutbox> {
  const temp = await tempOutbox(now)
  temps.push(temp)
  return temp
}

/** Leaves `count` unsettled writes, the `n`th sent `n` minutes before `NOW`. */
async function leaveWrites(temp: TempOutbox, count: number): Promise<void> {
  for (let n = 1; n <= count; n++) {
    await leftover(temp.paths, idOf(n), ledgerOf([ledgerStep({ step: `step_${n}`, at: iso(ago(n * MINUTE_MS)) })]))
  }
}

describe("listUnsettledWrites", () => {
  test("gives none for an outbox that is not there, and creates nothing", async () => {
    const temp = await open()
    expect(await listUnsettledWrites(temp.paths, NOW)).toEqual([])
    expect(existsSync(temp.paths.dir)).toBe(false)
  })

  test("lists every unsettled write, newest step first, beyond what the account read shows", async () => {
    const temp = await open()
    const count = MAX_UNSETTLED_SHOWN + 5
    await leaveWrites(temp, count)
    const writes = await listUnsettledWrites(temp.paths, NOW)
    expect(writes).toHaveLength(count)
    expect(writes.map((write) => write.step).slice(0, 3)).toEqual(["step_1", "step_2", "step_3"])
    expect(writes.at(-1)?.step).toBe(`step_${count}`)
  })

  test("readUnsettledWrites is its slice: the same order, at most the most it shows, and the total", async () => {
    const temp = await open()
    const count = MAX_UNSETTLED_SHOWN + 5
    await leaveWrites(temp, count)
    const all = await listUnsettledWrites(temp.paths, NOW)
    expect(await readUnsettledWrites(temp.paths, NOW)).toEqual({
      writes: all.slice(0, MAX_UNSETTLED_SHOWN),
      total: count,
    })
  })

  test("leaves out a write that is settled and one still being sent within the time limit", async () => {
    const temp = await open()
    await leftover(temp.paths, idOf(1), ledgerOf([ledgerStep({ status: "done" })]))
    await leftover(temp.paths, idOf(2), ledgerOf([ledgerStep({ status: "sending" })]))
    expect(await listUnsettledWrites(temp.paths, NOW)).toEqual([])
    expect(await listUnsettledWrites(temp.paths, NOW + IN_PROGRESS_GRACE_MS)).toMatchObject([{ status: "unanswered" }])
  })
})

describe("Outbox.unsettled", () => {
  test("is what listUnsettledWrites says of the label's paths at the outbox's clock", async () => {
    let now = NOW
    const temp = await open(() => now)
    await leftover(temp.paths, idOf(1), ledgerOf([ledgerStep({ status: "sending" })]))
    expect(await temp.outbox.unsettled()).toEqual([])
    now = NOW + IN_PROGRESS_GRACE_MS
    expect(await temp.outbox.unsettled()).toEqual(await listUnsettledWrites(temp.paths, now))
    expect(await temp.outbox.unsettled()).toHaveLength(1)
  })

  test("gives none and creates nothing before any write was begun", async () => {
    const temp = await open()
    expect(await temp.outbox.unsettled()).toEqual([])
    expect(existsSync(temp.paths.dir)).toBe(false)
  })

  test("reads only: nothing is locked, created, pruned or changed, however often it is asked", async () => {
    const temp = await open()
    await leaveWrites(temp, 3)
    await leftover(temp.paths, idOf(9), ledgerOf([ledgerStep({ status: "done" })]))
    const before = await treeOf(temp.paths.dir)
    await temp.outbox.unsettled()
    await temp.outbox.unsettled()
    expect(await treeOf(temp.paths.dir)).toEqual(before)
    expect(await listOutbox(temp.paths)).toEqual([idOf(1), idOf(2), idOf(3), idOf(9)])
  })

  test("names a write this outbox began and left uncertain", async () => {
    const temp = await open()
    const entry = await temp.outbox.begin({ ...META, draft: 7 })
    await toolError(
      entry.step("create_draft", DECISIVE, async () => {
        throw uncertain("status", "A request failed.")
      }),
    )
    expect(await temp.outbox.unsettled()).toMatchObject([
      { tool: META.tool, draft: 7, step: "create_draft", status: "uncertain" },
    ])
  })

  test("names a write begun with no publication as null, and keeps its ledger when it is uncertain", async () => {
    const temp = await open()
    const entry = await temp.outbox.begin({ tool: "note_create" })
    await toolError(
      entry.step("post_note", DECISIVE, async () => {
        throw uncertain("status", "A request failed.")
      }),
    )
    await entry.close()
    expect(await temp.outbox.unsettled()).toMatchObject([
      { tool: "note_create", publication: null, draft: null, step: "post_note", status: "uncertain" },
    ])
  })
})
