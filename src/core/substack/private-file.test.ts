import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { writePrivateFile } from "./private-file"

const OWNER_ONLY = 0o600

const tempDirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ssfile-"))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe("writePrivateFile", () => {
  test("writes the content with mode 600", async () => {
    const path = join(await tempDir(), "state.json")
    await writePrivateFile(path, '{"a":1}')
    expect(await readFile(path, "utf8")).toBe('{"a":1}')
    expect((await stat(path)).mode & 0o777).toBe(OWNER_ONLY)
  })

  test("replaces an existing file whole, and makes it private", async () => {
    const dir = await tempDir()
    const path = join(dir, "state.json")
    await writeFile(path, "old content that is longer", { mode: 0o644 })
    await writePrivateFile(path, "new")
    expect(await readFile(path, "utf8")).toBe("new")
    expect((await stat(path)).mode & 0o777).toBe(OWNER_ONLY)
  })

  test("leaves no temporary file behind", async () => {
    const dir = await tempDir()
    await writePrivateFile(join(dir, "state.json"), "x")
    await writePrivateFile(join(dir, "state.json"), "y")
    expect(await readdir(dir)).toEqual(["state.json"])
  })

  test("fails without leaving a temporary file when the target is a directory", async () => {
    const dir = await tempDir()
    await mkdir(join(dir, "state.json"))
    await expect(writePrivateFile(join(dir, "state.json"), "x")).rejects.toThrow()
    expect(await readdir(dir)).toEqual(["state.json"])
  })
})
