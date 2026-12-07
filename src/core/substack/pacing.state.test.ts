import { afterEach, describe, expect, test } from "bun:test"
import { readFile, stat, writeFile } from "node:fs/promises"
import { ensureLabelDir, type LabelPaths } from "./labels"
import { removeTempDirs, tempStateDir } from "./pacing.testing"
import { EMPTY_PACING_STATE, readPacingState, writePacingState, type PacingState } from "./pacing-state"
import { rejected } from "./transport.testing"

const OWNER_ONLY = 0o600

const SAVED: PacingState = {
  reads: [1_700_000_000_000, 1_700_000_005_000],
  writes: [1_700_000_002_000],
  refused: { fingerprint: "0123456789abcdef", error: "suspended", at: "2026-01-01T00:00:00.000Z" },
  rate_limited_until: "2026-01-01T01:00:00.000Z",
}

afterEach(removeTempDirs)

async function label(): Promise<LabelPaths> {
  return ensureLabelDir(await tempStateDir(), "default")
}

async function stored(text: string): Promise<LabelPaths> {
  const paths = await label()
  await writeFile(paths.pacing, text)
  return paths
}

describe("readPacingState", () => {
  test("a missing file is the empty state", async () => {
    expect(await readPacingState(await label())).toEqual(EMPTY_PACING_STATE)
  })

  test("unknown keys are ignored", async () => {
    const paths = await stored(JSON.stringify({ ...SAVED, extra: 1, refused: { ...SAVED.refused, more: true } }))
    expect(await readPacingState(paths)).toEqual(SAVED)
  })

  test("keys an older file lacks are filled from the empty state", async () => {
    expect(await readPacingState(await stored("{}"))).toEqual(EMPTY_PACING_STATE)
    expect(await readPacingState(await stored('{"reads":[5]}'))).toEqual({ ...EMPTY_PACING_STATE, reads: [5] })
  })

  test("a refusal with no error text keeps null", async () => {
    const refused = { fingerprint: "ab", error: null, at: "2026-01-01T00:00:00.000Z" }
    expect((await readPacingState(await stored(JSON.stringify({ refused })))).refused).toEqual(refused)
  })
})

describe("readPacingState on a file that is there but wrong", () => {
  const CORRUPT: Record<string, string> = {
    "an empty file": "",
    "text that is not JSON": "{not json",
    "a JSON null": "null",
    "a JSON array": "[]",
    "reads holding a string": '{"reads":"many"}',
    "writes holding a string among numbers": '{"writes":[1,"2"]}',
    "reads holding null": '{"reads":[null]}',
    "a number that is not finite": '{"reads":[1e999]}',
    "refused of the wrong shape": '{"refused":{"fingerprint":1}}',
    "refused as a string": '{"refused":"yes"}',
    "refused with no at": '{"refused":{"fingerprint":"a","error":null}}',
    "a rate limit that is not a time": '{"rate_limited_until":"soon"}',
    "a rate limit that is a number": '{"rate_limited_until":5}',
  }

  for (const [name, text] of Object.entries(CORRUPT)) {
    test(`fails as internal_error naming the file: ${name}`, async () => {
      const paths = await stored(text)
      const error = await rejected(readPacingState(paths))
      expect(error).toMatchObject({ name: "ToolError", code: "internal_error" })
      const { message } = error as Error
      expect(message).toContain(paths.pacing)
      expect(message).toContain("cannot be read")
      expect(message).toContain("Repair the file or remove it")
    })
  }

  test("fails as internal_error naming the path when it cannot be read, such as a directory", async () => {
    const paths = await label()
    await expect(readPacingState({ ...paths, pacing: paths.dir })).rejects.toMatchObject({
      code: "internal_error",
      message: expect.stringContaining(paths.dir),
    })
  })
})

describe("writePacingState", () => {
  test("a written state is read back, in a private file ending in a newline", async () => {
    const paths = await label()
    await writePacingState(paths, SAVED)
    expect(await readPacingState(paths)).toEqual(SAVED)
    expect((await stat(paths.pacing)).mode & 0o777).toBe(OWNER_ONLY)
    expect((await readFile(paths.pacing, "utf8")).endsWith("}\n")).toBe(true)
  })

  test("replaces the whole state", async () => {
    const paths = await label()
    await writePacingState(paths, SAVED)
    await writePacingState(paths, EMPTY_PACING_STATE)
    expect(await readPacingState(paths)).toEqual(EMPTY_PACING_STATE)
  })

  test("writes the four keys only, the times ascending", async () => {
    const paths = await label()
    const extra = { ...SAVED, reads: [30, 10, 20], writes: [2, 1], extra: "dropped" }
    await writePacingState(paths, extra)
    const written = JSON.parse(await readFile(paths.pacing, "utf8"))
    expect(Object.keys(written).sort()).toEqual(["reads", "refused", "rate_limited_until", "writes"].sort())
    expect(written.reads).toEqual([10, 20, 30])
    expect(written.writes).toEqual([1, 2])
  })

  test("does not reorder the state it is given", async () => {
    const reads = [30, 10]
    await writePacingState(await label(), { ...EMPTY_PACING_STATE, reads })
    expect(reads).toEqual([30, 10])
  })
})
