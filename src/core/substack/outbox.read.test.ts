import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { LEDGER_FILE, ledgerText, UNSETTLED_KEEP_MS } from "./outbox-ledger"
import { IN_PROGRESS_GRACE_MS, MAX_UNSETTLED_SHOWN, readUnsettledWrites } from "./outbox-read"
import {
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
import { WRITE_CALL_TIMEOUT_MS } from "./paced-call"
import { ago, iso, MINUTE_MS, NOW } from "./pacing.testing"

let temp: TempOutbox

beforeEach(async () => {
  temp = await tempOutbox()
})
afterEach(() => temp.remove())

const read = () => readUnsettledWrites(temp.paths, NOW)

describe("readUnsettledWrites", () => {
  test("gives none for an outbox that is not there, and creates nothing", async () => {
    expect(await read()).toEqual({ writes: [], total: 0 })
    expect(existsSync(temp.paths.dir)).toBe(false)
  })

  test("gives none for an empty outbox", async () => {
    await mkdir(temp.paths.outbox, { recursive: true })
    expect(await read()).toEqual({ writes: [], total: 0 })
  })

  test("names an uncertain write by its tool, publication, draft, step and times", async () => {
    const started = iso(ago(10 * MINUTE_MS))
    const at = iso(ago(9 * MINUTE_MS))
    await leftover(
      temp.paths,
      idOf(1),
      ledgerOf([ledgerStep({ step: "update_draft", at, status: "uncertain" })], {
        tool: "draft_update",
        draft: 7,
        started,
      }),
    )
    expect(await read()).toEqual({
      writes: [
        {
          tool: "draft_update",
          publication: META.publication,
          draft: 7,
          step: "update_draft",
          status: "uncertain",
          started,
          at,
        },
      ],
      total: 1,
    })
  })

  test("names no publication for a write that had none, and keeps it like any other", async () => {
    const started = iso(ago(10 * MINUTE_MS))
    await leftover(temp.paths, idOf(1), ledgerOf([ledgerStep()], { tool: "note_create", publication: null, started }))
    expect(await read()).toMatchObject({
      writes: [{ tool: "note_create", publication: null, draft: null, started }],
      total: 1,
    })
  })

  test("names no draft for a write that had none", async () => {
    await leftover(temp.paths, idOf(1), ledgerOf([ledgerStep()]))
    expect((await read()).writes[0]?.draft).toBeNull()
  })

  test("shows a step that is being sent as unanswered only once the call's time limit has passed", async () => {
    expect(IN_PROGRESS_GRACE_MS).toBe(WRITE_CALL_TIMEOUT_MS)
    const sendingSince = (ms: number) => ledgerOf([ledgerStep({ status: "sending", at: iso(ago(ms)) })])
    await leftover(temp.paths, idOf(1), sendingSince(IN_PROGRESS_GRACE_MS - 1))
    expect(await read()).toEqual({ writes: [], total: 0 })

    await leftover(temp.paths, idOf(2), sendingSince(IN_PROGRESS_GRACE_MS))
    const { writes, total } = await read()
    expect(total).toBe(1)
    expect(writes[0]).toMatchObject({ status: "unanswered", at: iso(ago(IN_PROGRESS_GRACE_MS)) })
  })

  test("names the last decisive step whose outcome is unknown", async () => {
    const early = iso(ago(5 * MINUTE_MS))
    const late = iso(ago(4 * MINUTE_MS))
    await leftover(
      temp.paths,
      idOf(1),
      ledgerOf([
        ledgerStep({ step: "first", at: early, status: "uncertain" }),
        ledgerStep({ step: "second", at: late, status: "done" }),
        ledgerStep({ step: "third", at: late, status: "uncertain", decisive: false }),
      ]),
    )
    expect((await read()).writes[0]).toMatchObject({ step: "first", at: early })
  })

  test("ignores a step that is not decisive and a write that is settled", async () => {
    await leftover(temp.paths, idOf(1), ledgerOf([ledgerStep({ decisive: false, status: "uncertain" })]))
    await leftover(temp.paths, idOf(2), ledgerOf([ledgerStep({ status: "done" }), ledgerStep({ status: "not_done" })]))
    await leftover(temp.paths, idOf(3), ledgerOf([]))
    expect(await read()).toEqual({ writes: [], total: 0 })
  })

  test("lists the newest step first", async () => {
    for (const [n, minutes] of [
      [1, 30],
      [2, 10],
      [3, 20],
    ] as const) {
      await leftover(
        temp.paths,
        idOf(n),
        ledgerOf([ledgerStep({ step: `step_${n}`, at: iso(ago(minutes * MINUTE_MS)) })]),
      )
    }
    expect((await read()).writes.map((write) => write.step)).toEqual(["step_2", "step_3", "step_1"])
  })

  test("lists at most 20 and counts them all", async () => {
    const count = MAX_UNSETTLED_SHOWN + 5
    for (let n = 1; n <= count; n++) {
      await leftover(temp.paths, idOf(n), ledgerOf([ledgerStep({ step: `step_${n}`, at: iso(ago(n * MINUTE_MS)) })]))
    }
    const { writes, total } = await read()
    expect(total).toBe(count)
    expect(writes).toHaveLength(MAX_UNSETTLED_SHOWN)
    expect(writes[0]?.step).toBe("step_1")
    expect(writes.at(-1)?.step).toBe(`step_${MAX_UNSETTLED_SHOWN}`)
  })

  test("hides a write begun 30 days ago or more", async () => {
    await leftover(temp.paths, idOf(1), ledgerOf([ledgerStep()], { started: iso(ago(UNSETTLED_KEEP_MS)) }))
    expect(await read()).toEqual({ writes: [], total: 0 })
    await leftover(temp.paths, idOf(2), ledgerOf([ledgerStep()], { started: iso(ago(UNSETTLED_KEEP_MS - 1)) }))
    expect((await read()).total).toBe(1)
  })
})

describe("readUnsettledWrites skips what is not a ledger this code wrote", () => {
  const valid = ledgerOf([ledgerStep()])
  const bad: [string, unknown][] = [
    ["a tool that fails its pattern", { ...valid, tool: "Draft-Create" }],
    ["a publication that is not a Substack host", { ...valid, publication: "ann.example.com" }],
    ["a publication that is blank", { ...valid, publication: "" }],
    ["a publication that is missing", (({ publication: _publication, ...rest }) => rest)(valid)],
    ["a draft that is a string", { ...valid, draft: "7" }],
    ["a draft of zero", { ...valid, draft: 0 }],
    ["a draft that is missing", (({ draft: _draft, ...rest }) => rest)(valid)],
    ["another version", { ...valid, version: 2 }],
    ["a key it never writes", { ...valid, note: "a title" }],
    ["a started time that is not a time", { ...valid, started: "yesterday" }],
    ["a started time that is a date only", { ...valid, started: "2026-03-01" }],
    ["steps that are not a list", { ...valid, steps: {} }],
    ["a step name that fails its pattern", { ...valid, steps: [{ ...ledgerStep(), step: "Upload Image" }] }],
    ["a status it does not know", { ...valid, steps: [{ ...ledgerStep(), status: "failed" }] }],
    ["a decisive flag that is a string", { ...valid, steps: [{ ...ledgerStep(), decisive: "true" }] }],
    ["a step time that is not a time", { ...valid, steps: [{ ...ledgerStep(), at: "soon" }] }],
    ["a step with a key it never writes", { ...valid, steps: [{ ...ledgerStep(), file: "/home/a.png" }] }],
    ["a step that is a string", { ...valid, steps: ["uncertain"] }],
    ["an array", [valid]],
    ["null", null],
  ]

  test.each(bad)("%s", async (_name, ledger) => {
    const dir = await leftover(temp.paths, idOf(1), valid)
    await writeFile(join(dir, LEDGER_FILE), JSON.stringify(ledger))
    expect(await read()).toEqual({ writes: [], total: 0 })
  })

  test("a ledger that is not JSON, an empty one and a directory without one", async () => {
    const text = await leftover(temp.paths, idOf(1), valid)
    await writeFile(join(text, LEDGER_FILE), "{ not json")
    const empty = await leftover(temp.paths, idOf(2), valid)
    await writeFile(join(empty, LEDGER_FILE), "")
    await mkdir(join(temp.paths.outbox, idOf(3)))
    expect(await read()).toEqual({ writes: [], total: 0 })
  })

  test("a ledger that is a directory or a link, and a ledger of a size no write has", async () => {
    const asDirectory = join(temp.paths.outbox, idOf(1))
    await mkdir(join(asDirectory, LEDGER_FILE), { recursive: true })
    const outside = join(temp.paths.dir, "outside.json")
    await writeFile(outside, ledgerText(valid))
    const asLink = join(temp.paths.outbox, idOf(2))
    await mkdir(asLink)
    await symlink(outside, join(asLink, LEDGER_FILE))
    const large = await leftover(temp.paths, idOf(3), valid)
    await writeFile(join(large, LEDGER_FILE), ` ${ledgerText(valid)}`.padEnd(2 * 1024 * 1024))
    expect(await read()).toEqual({ writes: [], total: 0 })
  })

  test("an entry whose name is not a write's, a stray file and a link to a directory: only the real write counts", async () => {
    await leftover(temp.paths, "draft_update", valid)
    await writeFile(join(temp.paths.outbox, "stray"), ledgerText(valid))
    const real = await leftover(temp.paths, idOf(9), valid)
    await symlink(real, join(temp.paths.outbox, idOf(1)))
    expect((await read()).total).toBe(1)
  })

  test("does not let a bad entry hide a good one", async () => {
    await leftover(temp.paths, idOf(1), valid)
    const bad = await leftover(temp.paths, idOf(2), valid)
    await writeFile(join(bad, LEDGER_FILE), "{")
    expect((await read()).total).toBe(1)
  })

  test("creates and changes nothing", async () => {
    await leftover(temp.paths, idOf(1), valid)
    const stale = await leftover(temp.paths, idOf(2), valid)
    await writeFile(join(stale, LEDGER_FILE), "{")
    await writeFile(join(temp.paths.outbox, "stray"), "x")
    const before = await treeOf(temp.paths.dir)
    await read()
    await read()
    expect(await treeOf(temp.paths.dir)).toEqual(before)
    expect(await listOutbox(temp.paths)).toEqual([idOf(1), idOf(2), "stray"])
  })
})
