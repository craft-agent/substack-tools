import { afterEach, describe, expect, test } from "bun:test"
import { chmod, mkdir, readFile, readdir, stat, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { ErrorCode } from "../errors"
import { tryCallLock } from "./call-lock"
import { FAKE_COOKIE_HEADER, toolError } from "./client.testing"
import { ensureLabelDir, stateRoot } from "./labels"
import { removeTempDirs, tempStateDir } from "./pacing.testing"
import { removeLabel } from "./removal"

afterEach(removeTempDirs)

/** A label directory holding a cookie file, a pacing file and a nested file, as a used account has. */
async function makeLabel(stateDir: string, label: string): Promise<string> {
  const paths = await ensureLabelDir(stateDir, label)
  await writeFile(paths.cookies, FAKE_COOKIE_HEADER, { mode: 0o600 })
  await writeFile(paths.pacing, "{}")
  await mkdir(paths.outbox)
  await writeFile(join(paths.outbox, "ledger"), "x")
  return paths.dir
}

async function codeOf(run: () => Promise<unknown>): Promise<ErrorCode> {
  return (await toolError(run())).code
}

describe("removeLabel", () => {
  test("removes the whole label and nothing beside it, leaving no detached copy", async () => {
    const stateDir = await tempStateDir()
    await makeLabel(stateDir, "work")
    const other = await makeLabel(stateDir, "other")
    await mkdir(join(stateDir, "grants"))

    await removeLabel({ stateDir, label: "work" })

    expect(await readdir(stateRoot(stateDir).accounts)).toEqual(["other"])
    expect(await readFile(join(other, "cookies"), "utf8")).toBe(FAKE_COOKIE_HEADER)
    expect((await readdir(stateDir)).sort()).toEqual(["accounts", "grants"])
  })

  test("takes a label whose files cannot be read", async () => {
    const stateDir = await tempStateDir()
    const dir = await makeLabel(stateDir, "work")
    await chmod(join(dir, "cookies"), 0o000)

    await removeLabel({ stateDir, label: "work" })

    expect(await readdir(stateRoot(stateDir).accounts)).toEqual([])
  })

  test("takes a label that holds a call lock file", async () => {
    const stateDir = await tempStateDir()
    const dir = await makeLabel(stateDir, "work")
    tryCallLock(join(dir, "call.lock"))!()

    await removeLabel({ stateDir, label: "work" })

    expect(await readdir(stateRoot(stateDir).accounts)).toEqual([])
  })

  test("can be repeated for a label that was set up again", async () => {
    const stateDir = await tempStateDir()
    await makeLabel(stateDir, "work")
    await removeLabel({ stateDir, label: "work" })
    await makeLabel(stateDir, "work")

    await removeLabel({ stateDir, label: "work" })

    expect(await readdir(stateRoot(stateDir).accounts)).toEqual([])
  })

  test("refuses a missing label", async () => {
    const stateDir = await tempStateDir()
    await makeLabel(stateDir, "work")

    expect(await codeOf(() => removeLabel({ stateDir, label: "absent" }))).toBe("not_found")
    expect(await readdir(stateRoot(stateDir).accounts)).toEqual(["work"])
  })

  test("refuses an invalid label", async () => {
    const stateDir = await tempStateDir()
    const dir = await makeLabel(stateDir, "work")

    expect(await codeOf(() => removeLabel({ stateDir, label: "../work" }))).toBe("invalid_argument")
    expect(await codeOf(() => removeLabel({ stateDir, label: "Work" }))).toBe("invalid_argument")
    expect((await stat(dir)).isDirectory()).toBe(true)
  })

  test("refuses a symlink and a plain file, leaving the symlink's target alone", async () => {
    const stateDir = await tempStateDir()
    await ensureLabelDir(stateDir, "work")
    const { accounts } = stateRoot(stateDir)
    const target = join(await tempStateDir(), "target")
    await mkdir(target)
    await writeFile(join(target, "keep"), "x")
    await symlink(target, join(accounts, "linked"))
    await writeFile(join(accounts, "plain"), "x")

    expect(await codeOf(() => removeLabel({ stateDir, label: "linked" }))).toBe("invalid_argument")
    expect(await codeOf(() => removeLabel({ stateDir, label: "plain" }))).toBe("invalid_argument")
    expect(await readdir(target)).toEqual(["keep"])
    expect((await readdir(accounts)).sort()).toEqual(["linked", "plain", "work"])
  })

  test("leaves the state while a call holds the lock, and removes it once the call ends", async () => {
    const stateDir = await tempStateDir()
    const dir = await makeLabel(stateDir, "work")
    const release = tryCallLock(join(dir, "call.lock"))!
    try {
      expect(await codeOf(() => removeLabel({ stateDir, label: "work" }))).toBe("invalid_argument")
      expect(await readdir(stateRoot(stateDir).accounts)).toEqual(["work"])
      expect(await readFile(join(dir, "cookies"), "utf8")).toBe(FAKE_COOKIE_HEADER)
    } finally {
      release()
    }

    await removeLabel({ stateDir, label: "work" })

    expect(await readdir(stateRoot(stateDir).accounts)).toEqual([])
  })
})

describe("removeLabel when deleting fails", () => {
  // Root ignores directory permissions, so nothing blocks the deletion there.
  test.skipIf(process.getuid?.() === 0)("names the detached directory and does not put it back", async () => {
    const stateDir = await tempStateDir()
    const dir = await makeLabel(stateDir, "work")
    const outbox = join(dir, "outbox")
    await chmod(outbox, 0o500)
    try {
      const error = await toolError(removeLabel({ stateDir, label: "work" }))
      const { accounts } = stateRoot(stateDir)
      const detached = (await readdir(accounts)).find((name) => name.startsWith(".removed-work-"))
      expect(error.code).toBe("upstream_error")
      expect(detached).toBeDefined()
      expect(error.message).toContain(join(accounts, detached!))
      expect((await readdir(accounts)).includes("work")).toBe(false)
      await chmod(join(accounts, detached!, "outbox"), 0o700)
    } finally {
      await chmod(outbox, 0o700).catch(() => {})
    }
  })
})
