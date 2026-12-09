import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { ToolError } from "../errors"
import { LEDGER_FILE, parseLedger } from "./outbox-ledger"
import { DECISIVE, listOutbox, META, modeOf, STEP, storedLedger, tempOutbox, type TempOutbox } from "./outbox.testing"
import { NOW } from "./pacing.testing"
import { rejected } from "./transport.testing"

let temp: TempOutbox

beforeEach(async () => {
  temp = await tempOutbox()
})
afterEach(() => temp.remove())

describe("the ledger", () => {
  test("holds only the tool, publication, draft, times and steps", async () => {
    const entry = await temp.outbox.begin({ ...META, draft: 12 })
    await entry.step("upload_image", { decisive: false }, async () => {})
    await entry
      .step(STEP, DECISIVE, async () => {
        throw new ToolError("uncertain", "may have arrived")
      })
      .catch(() => {})
    const started = new Date(NOW).toISOString()
    const expected = {
      version: 1,
      tool: "draft_create",
      publication: "ann.substack.com",
      draft: 12,
      started,
      steps: [
        { step: "upload_image", decisive: false, at: started, status: "done" },
        { step: STEP, decisive: true, at: started, status: "uncertain" },
      ],
    }
    expect(await readFile(join(entry.dir, LEDGER_FILE), "utf8")).toBe(`${JSON.stringify(expected)}\n`)
  })

  test("names no publication for a write that has none, as null, keeping the version", async () => {
    const entry = await temp.outbox.begin({ tool: "note_create" })
    expect(await storedLedger(entry)).toMatchObject({ version: 1, tool: "note_create", publication: null, draft: null })
    expect(parseLedger(await readFile(join(entry.dir, LEDGER_FILE), "utf8"))).toMatchObject({ publication: null })
  })

  test("names no draft while there is none", async () => {
    const entry = await temp.outbox.begin(META)
    expect((await storedLedger(entry)).draft).toBeNull()
  })

  test("lives in a directory of 32 lowercase hex characters, a new one for each write", async () => {
    const first = await temp.outbox.begin(META)
    await first
      .step(STEP, DECISIVE, () => Promise.reject(new ToolError("uncertain", "may have arrived")))
      .catch(() => {})
    const second = await temp.outbox.begin(META)
    const names = await listOutbox(temp.paths)
    expect(names).toHaveLength(2)
    for (const name of names) expect(name).toMatch(/^[0-9a-f]{32}$/)
    expect(first.dir).not.toBe(second.dir)
  })

  test("is private: the directories are 700 and the ledger 600", async () => {
    const entry = await temp.outbox.begin(META)
    await entry.step(STEP, DECISIVE, async () => {})
    expect(await modeOf(temp.paths.outbox)).toBe(0o700)
    expect(await modeOf(entry.dir)).toBe(0o700)
    expect(await modeOf(join(entry.dir, LEDGER_FILE))).toBe(0o600)
  })
})

describe("names are checked on the way in", () => {
  const badTools = ["", "Draft", "1draft", "draft-create", "draft create", "a".repeat(65), "draft\n"]
  const badHosts = [
    "",
    "ann.example.com",
    "Ann.substack.com",
    "substack.com",
    ".substack.com",
    "ann.substack.com.evil.test",
    "ann_b.substack.com",
    "ann.substack.com/x",
    "https://ann.substack.com",
  ]
  const badDrafts = [0, -1, 1.5, Number.NaN, 2 ** 53, null as unknown as number]

  async function refused(meta: Parameters<TempOutbox["outbox"]["begin"]>[0]): Promise<void> {
    const error = await rejected(temp.outbox.begin(meta))
    expect(error).toBeInstanceOf(ToolError)
    expect((error as ToolError).code).toBe("internal_error")
    expect(existsSync(temp.paths.outbox)).toBe(false)
  }

  test.each(badTools)("the tool %j is refused and nothing is written", (tool) => refused({ ...META, tool }))

  test.each(badHosts)("the publication %j is refused and nothing is written", (publication) =>
    refused({ ...META, publication }),
  )

  test("a publication that is null is refused too: a write with none leaves it out", () =>
    refused({ ...META, publication: null as unknown as string }))

  test.each(badDrafts)("the draft %p is refused and nothing is written", (draft) => refused({ ...META, draft }))

  test.each(badTools)("the step name %j is refused and nothing is sent or written", async (name) => {
    const entry = await temp.outbox.begin(META)
    let calls = 0
    const error = await rejected(
      entry.step(name, DECISIVE, async () => {
        calls++
      }),
    )
    expect((error as ToolError).code).toBe("internal_error")
    expect(calls).toBe(0)
    expect((await storedLedger(entry)).steps).toEqual([])
  })

  test("a step whose options do not say whether it is decisive is refused", async () => {
    const entry = await temp.outbox.begin(META)
    const options = {} as { decisive: boolean }
    expect(((await rejected(entry.step(STEP, options, async () => {}))) as ToolError).code).toBe("internal_error")
  })

  test("accepts the longest tool and step names and a publication with a hyphen", async () => {
    const name = `a${"b_9".repeat(21)}`
    expect(name).toHaveLength(64)
    const entry = await temp.outbox.begin({ tool: name, publication: "my-letter.substack.com", draft: 2 ** 53 - 1 })
    await entry.step(name, DECISIVE, async () => {})
    expect((await storedLedger(entry)).tool).toBe(name)
  })

  test("a clock that gives no time is an internal_error and writes nothing", async () => {
    const broken = await tempOutbox(() => Number.NaN)
    try {
      const error = await rejected(broken.outbox.begin(META))
      expect((error as ToolError).code).toBe("internal_error")
      expect(existsSync(broken.paths.outbox)).toBe(false)
    } finally {
      await broken.remove()
    }
  })
})
