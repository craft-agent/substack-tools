import { afterEach, describe, expect, test } from "bun:test"
import { chmod } from "node:fs/promises"
import { IN_PROGRESS_GRACE_MS, MAX_UNSETTLED_SHOWN } from "../substack/outbox-read"
import { idOf, ledgerOf, ledgerStep, leftover, META } from "../substack/outbox.testing"
import { substackAccountRead } from "./read"
import { COOKIES, NOW, ago, fixture, iso, readyFixture, removeTempDirs, snapshot } from "./read.testing"
import { accountReadOutput } from "./schemas"

afterEach(removeTempDirs)

type Row = {
  health: string
  reasons: string[]
  action: string | null
  hint: string | null
  unsettled_writes: Record<string, unknown>[]
  unsettled_writes_total: number
}

async function rows(h: Awaited<ReturnType<typeof fixture>>, args: unknown = {}): Promise<Row[]> {
  return ((await h.read(args)) as { accounts: Row[] }).accounts
}

const STARTED = iso(NOW - 60_000)

/** What a row says about the account's state, with its state directory blanked, to compare two accounts in different directories. */
function verdict(row: Row | undefined, stateDir: string): unknown {
  const parts = [row?.health, row?.reasons, row?.action, row?.hint]
  return JSON.parse(JSON.stringify(parts).replaceAll(stateDir, "<state>"))
}

describe("the unsettled writes of an account", () => {
  test("are none for an account that never wrote", async () => {
    const h = await readyFixture()
    const [row] = await rows(h)
    expect(row).toMatchObject({ unsettled_writes: [], unsettled_writes_total: 0 })
  })

  test("name an uncertain write without anything of what it wrote", async () => {
    const h = await readyFixture()
    await leftover(
      h.paths,
      idOf(1),
      ledgerOf([ledgerStep({ step: "update_draft", at: iso(NOW - 30_000) })], {
        tool: "draft_update",
        draft: 7,
        started: STARTED,
      }),
    )
    const [row] = await rows(h)
    expect(row?.unsettled_writes).toEqual([
      {
        tool: "draft_update",
        publication: META.publication,
        draft: 7,
        step: "update_draft",
        status: "uncertain",
        started: STARTED,
        at: iso(NOW - 30_000),
      },
    ])
    expect(row?.unsettled_writes_total).toBe(1)
  })

  test("name a write that has no publication with null, as the output schema allows", async () => {
    const h = await readyFixture()
    await leftover(
      h.paths,
      idOf(1),
      ledgerOf([ledgerStep({ step: "post_note", at: iso(NOW - 30_000) })], {
        tool: "substack_note_create",
        publication: null,
        started: STARTED,
      }),
    )
    const result = await h.read()
    const [row] = (result as { accounts: Row[] }).accounts
    expect(row?.unsettled_writes).toEqual([
      {
        tool: "substack_note_create",
        publication: null,
        draft: null,
        step: "post_note",
        status: "uncertain",
        started: STARTED,
        at: iso(NOW - 30_000),
      },
    ])
    expect(accountReadOutput.parse(result)).toEqual(result as ReturnType<typeof accountReadOutput.parse>)
  })

  test("name a write whose call ended without an answer, once the call's time limit has passed", async () => {
    const h = await readyFixture()
    const sending = (ms: number) => ledgerOf([ledgerStep({ status: "sending", at: iso(ago(ms)) })])
    await leftover(h.paths, idOf(1), sending(IN_PROGRESS_GRACE_MS - 1))
    expect((await rows(h))[0]).toMatchObject({ unsettled_writes: [], unsettled_writes_total: 0 })
    await leftover(h.paths, idOf(2), sending(IN_PROGRESS_GRACE_MS))
    expect((await rows(h))[0]?.unsettled_writes).toMatchObject([{ status: "unanswered" }])
  })

  test("list at most 20 and count them all", async () => {
    const h = await readyFixture()
    for (let n = 1; n <= MAX_UNSETTLED_SHOWN + 3; n++) {
      await leftover(h.paths, idOf(n), ledgerOf([ledgerStep({ at: iso(ago(n * 1000)) })]))
    }
    const [row] = await rows(h)
    expect(row?.unsettled_writes).toHaveLength(MAX_UNSETTLED_SHOWN)
    expect(row?.unsettled_writes_total).toBe(MAX_UNSETTLED_SHOWN + 3)
  })

  test("belong to their own account", async () => {
    const h = await fixture()
    await h.label("alpha", { cookies: COOKIES })
    const work = await h.label("work", { cookies: COOKIES })
    await leftover(work, idOf(1), ledgerOf([ledgerStep()]))
    const found = await rows(h)
    expect(found.map((row) => row.unsettled_writes_total)).toEqual([0, 1])
  })

  test("change no health, reason, action or hint", async () => {
    const files = [{ cookies: COOKIES }, {}]
    for (const options of files) {
      const without = await fixture()
      await without.label("default", options)
      const withWrite = await fixture()
      const paths = await withWrite.label("default", options)
      await leftover(paths, idOf(1), ledgerOf([ledgerStep()]))
      const [plain] = await rows(without)
      const [marked] = await rows(withWrite)
      expect(verdict(marked, withWrite.stateDir)).toEqual(verdict(plain, without.stateDir))
      expect(marked?.unsettled_writes_total).toBe(1)
    }
  })

  test("leave a result the output schema accepts", async () => {
    const h = await readyFixture()
    await leftover(h.paths, idOf(1), ledgerOf([ledgerStep()], { draft: 3 }))
    await leftover(h.paths, idOf(2), ledgerOf([ledgerStep({ status: "sending", at: iso(ago(IN_PROGRESS_GRACE_MS)) })]))
    const result = await h.read()
    expect(accountReadOutput.parse(result)).toEqual(result as ReturnType<typeof accountReadOutput.parse>)
    expect(substackAccountRead.output).toBe(accountReadOutput)
  })

  test("are none, and do not fail the read, when the outbox cannot be read", async () => {
    if (process.getuid?.() === 0) return
    const h = await readyFixture()
    await leftover(h.paths, idOf(1), ledgerOf([ledgerStep()]))
    await chmod(h.paths.outbox, 0o000)
    try {
      const [row] = await rows(h)
      expect(row).toMatchObject({ health: "ready", unsettled_writes: [], unsettled_writes_total: 0 })
    } finally {
      await chmod(h.paths.outbox, 0o700)
    }
  })

  test("are read without changing anything in the state directory", async () => {
    const h = await readyFixture()
    await leftover(h.paths, idOf(1), ledgerOf([ledgerStep()]))
    const before = await snapshot(h.stateDir)
    await h.read()
    expect(await snapshot(h.stateDir)).toEqual(before)
  })
})
