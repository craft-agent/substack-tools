import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, readdir, rm, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { ToolError } from "../errors"
import type { WriteEntry } from "./outbox"
import { LEDGER_FILE } from "./outbox-ledger"
import { DECISIVE, listOutbox, META, STEP, tempOutbox, type TempOutbox } from "./outbox.testing"

let temp: TempOutbox

beforeEach(async () => {
  temp = await tempOutbox()
})
afterEach(() => temp.remove())

const SIDE = { decisive: false }

const uncertain = (): Promise<never> => Promise.reject(new ToolError("uncertain", "may have arrived"))

/** Puts a copy and a folder with a file beside the ledger, as a tool does with an image. */
async function keepCopies(entry: WriteEntry): Promise<void> {
  await writeFile(join(entry.dir, "image.png"), "copy")
  await mkdir(join(entry.dir, "copies"))
  await writeFile(join(entry.dir, "copies", "two.png"), "copy")
}

describe("close", () => {
  test("removes the whole directory when every step is done", async () => {
    const entry = await temp.outbox.begin(META)
    await entry.step(STEP, DECISIVE, async () => {})
    await keepCopies(entry)
    await entry.close()
    expect(await listOutbox(temp.paths)).toEqual([])
  })

  test("keeps only the ledger when a decisive step is uncertain", async () => {
    const entry = await temp.outbox.begin(META)
    await keepCopies(entry)
    await entry.step(STEP, DECISIVE, uncertain).catch(() => {})
    await entry.close()
    expect(await readdir(entry.dir)).toEqual([LEDGER_FILE])
  })

  test("keeps only the ledger when a decisive step is left sending", async () => {
    const entry = await temp.outbox.begin(META)
    await keepCopies(entry)
    await entry.step(STEP, DECISIVE, () => Promise.reject(new Error("bug"))).catch(() => {})
    await entry.close()
    expect(await readdir(entry.dir)).toEqual([LEDGER_FILE])
  })

  test("removes the directory when only a step that is not decisive is uncertain", async () => {
    const entry = await temp.outbox.begin(META)
    await entry.step("upload_image", SIDE, uncertain).catch(() => {})
    await entry.close()
    expect(await listOutbox(temp.paths)).toEqual([])
  })

  test("removes the directory when a step that is not decisive is left sending and nothing decisive follows", async () => {
    const entry = await temp.outbox.begin(META)
    await entry.step("upload_image", SIDE, () => Promise.reject(new Error("aborted"))).catch(() => {})
    await entry.close()
    expect(await listOutbox(temp.paths)).toEqual([])
  })

  test("removes the directory when a decisive step was refused", async () => {
    const entry = await temp.outbox.begin(META)
    await entry.step(STEP, DECISIVE, () => Promise.reject(new ToolError("upstream_error", "refused"))).catch(() => {})
    await entry.close()
    expect(await listOutbox(temp.paths)).toEqual([])
  })

  test("removes a write that took no step", async () => {
    const entry = await temp.outbox.begin(META)
    await entry.close()
    expect(await listOutbox(temp.paths)).toEqual([])
  })

  test("twice does not throw, nor does it on a directory already removed", async () => {
    const kept = await temp.outbox.begin(META)
    await kept.step(STEP, DECISIVE, uncertain).catch(() => {})
    await kept.close()
    await kept.close()
    expect(await readdir(kept.dir)).toEqual([LEDGER_FILE])

    const gone = await temp.outbox.begin(META)
    await gone.close()
    await gone.close()
    await rm(kept.dir, { recursive: true })
    await kept.close()
    expect(existsSync(gone.dir)).toBe(false)
  })

  test("removes a link inside the directory and not what it points at", async () => {
    const outside = join(temp.paths.dir, "outside")
    await mkdir(outside, { recursive: true })
    await writeFile(join(outside, "keep.txt"), "mine")
    const entry = await temp.outbox.begin(META)
    await symlink(outside, join(entry.dir, "link"))
    await entry.close()
    expect(existsSync(entry.dir)).toBe(false)
    expect(existsSync(join(outside, "keep.txt"))).toBe(true)
  })
})
