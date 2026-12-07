import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { isToolError } from "../errors"
import { CALL_LOCK_HELD } from "./call-lock"
import { lockDir, type LockDir } from "./call-lock.testing"

let lock: LockDir

beforeEach(() => {
  lock = lockDir()
})

afterEach(() => lock.cleanUp())

function codeOf(run: () => unknown): string {
  try {
    run()
  } catch (error) {
    if (isToolError(error)) return error.code
    throw error
  }
  throw new Error("expected the call to throw")
}

describe("tryCallLock", () => {
  test("two connections in one process exclude each other", () => {
    const release = lock.acquire()
    expect(lock.tryTracked()).toBeUndefined()
    release()
  })

  test("a release lets the lock be taken again, and releasing twice is harmless", () => {
    const release = lock.acquire()
    release()
    const again = lock.acquire()
    release()
    expect(lock.tryTracked()).toBeUndefined()
    again()
    lock.acquire()()
  })

  test("the lock file stays in place and empty after a release", () => {
    lock.acquire()()
    expect(existsSync(lock.path)).toBe(true)
    expect(statSync(lock.path).size).toBe(0)
  })

  test("the file is 0600, whether created or already there with a wider mode", () => {
    lock.acquire()()
    expect(statSync(lock.path).mode & 0o777).toBe(0o600)
    rmSync(lock.path)
    writeFileSync(lock.path, "", { mode: 0o644 })
    lock.acquire()()
    expect(statSync(lock.path).mode & 0o777).toBe(0o600)
  })

  test("a missing directory is not_found and is not created", () => {
    const path = join(lock.dir, "missing", "call.lock")
    expect(codeOf(() => lock.tryTracked(path))).toBe("not_found")
    expect(existsSync(join(lock.dir, "missing"))).toBe(false)
  })

  test("a file that is not a database throws and is not read as a busy lock", () => {
    writeFileSync(lock.path, "stale pid 1234, not a database at all")
    expect(() => lock.tryTracked()).toThrow()
    expect(readFileSync(lock.path, "utf8")).toBe("stale pid 1234, not a database at all")
  })

  test("a symlink is refused and its target left alone", () => {
    const target = join(lock.dir, "target")
    writeFileSync(target, "keep", { mode: 0o644 })
    symlinkSync(target, lock.path)
    expect(codeOf(() => lock.tryTracked())).toBe("invalid_argument")
    expect(readFileSync(target, "utf8")).toBe("keep")
    expect(statSync(target).mode & 0o777).toBe(0o644)
  })

  test("a directory and a hard link are refused", () => {
    mkdirSync(lock.path)
    expect(codeOf(() => lock.tryTracked())).toBe("invalid_argument")
    rmSync(lock.path, { recursive: true })

    const other = join(lock.dir, "other")
    writeFileSync(other, "")
    linkSync(other, lock.path)
    expect(codeOf(() => lock.tryTracked())).toBe("invalid_argument")
  })

  test("names a generic reason for a held lock", () => {
    expect(CALL_LOCK_HELD).toContain("this account")
  })
})
