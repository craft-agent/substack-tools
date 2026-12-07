import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { writeFileSync } from "node:fs"
import {
  holdLockInChild,
  lockDir,
  tryLockInChild,
  type LockDir,
  type LockHolder,
  type LockRuntime,
} from "./call-lock.testing"

let lock: LockDir
const holders: LockHolder[] = []

beforeEach(() => {
  lock = lockDir()
})

afterEach(async () => {
  lock.cleanUp()
  await Promise.all(holders.splice(0).map((holder) => holder.kill()))
})

async function hold(runtime: LockRuntime): Promise<LockHolder> {
  const holder = await holdLockInChild(runtime, lock.path)
  holders.push(holder)
  return holder
}

describe.each<LockRuntime>(["bun", "node"])("a lock held by a %s process", (runtime) => {
  test("keeps this process out", async () => {
    await hold(runtime)
    expect(lock.tryTracked()).toBeUndefined()
  })

  test("is free again once the holder is killed", async () => {
    const holder = await hold(runtime)
    await holder.kill()
    const release = lock.tryTracked()
    expect(release).toBeDefined()
    release?.()
  })

  test("excludes this process on a file left behind by an earlier release", async () => {
    lock.tryTracked()?.()
    await hold(runtime)
    expect(lock.tryTracked()).toBeUndefined()
  })
})

describe("a lock held by this process", () => {
  test("keeps a separate process out until it is released", async () => {
    const release = lock.tryTracked()
    expect(release).toBeDefined()
    expect(await tryLockInChild(lock.path)).toBe("busy")
    release?.()
    expect(await tryLockInChild(lock.path)).toBe("held")
  })

  test("is not mistaken for busy by a process that finds a corrupt file", async () => {
    writeFileSync(lock.path, "not a database, just stale bytes")
    expect(await tryLockInChild(lock.path)).toBe("error")
  })

  test("holders in two runtimes exclude each other", async () => {
    await hold("node")
    expect(await tryLockInChild(lock.path)).toBe("busy")
  })
})
