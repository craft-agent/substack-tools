import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { isToolError } from "../errors"
import { CALL_LOCK_HELD, tryCallLock, waitForCallLock } from "./call-lock"
import { lockDir, type LockDir } from "./call-lock.testing"
import { rejected } from "./transport.testing"

let lock: LockDir

beforeEach(() => {
  lock = lockDir()
})

afterEach(() => lock.cleanUp())

describe("waitForCallLock", () => {
  test("takes a free lock at once", async () => {
    lock.track(await waitForCallLock(lock.path, { waitMs: 0 }))
    expect(tryCallLock(lock.path)).toBeUndefined()
  })

  test("waits while the lock is held and takes it once released", async () => {
    const holder = lock.acquire()
    setTimeout(holder, 60)
    lock.track(
      await waitForCallLock(lock.path, {
        waitMs: 5_000,
        pollMs: 10,
      }),
    )
    expect(tryCallLock(lock.path)).toBeUndefined()
  })

  test("gives up past waitMs with rate_limited and the call_lock reason", async () => {
    lock.acquire()
    let clock = 1_000
    const slept: number[] = []
    const error = await rejected(
      waitForCallLock(lock.path, {
        waitMs: 500,
        pollMs: 200,
        now: () => clock,
        sleep: async (ms) => {
          slept.push(ms)
          clock += ms
        },
      }),
    )

    expect(isToolError(error)).toBe(true)
    if (!isToolError(error)) return
    expect(error.code).toBe("rate_limited")
    expect(error.message).toBe(CALL_LOCK_HELD)
    expect(error.details).toEqual({ reason: "call_lock" })
    expect(slept).toEqual([200, 200, 100])
  })

  test("a given message and details word the refusal, the reason staying call_lock", async () => {
    lock.acquire()
    const error = await rejected(
      waitForCallLock(lock.path, {
        waitMs: 0,
        heldMessage: "Busy.",
        heldDetails: { source: "elsewhere", reason: "other" },
      }),
    )

    expect(isToolError(error) && error.message).toBe("Busy.")
    expect(isToolError(error) && error.details).toEqual({ source: "elsewhere", reason: "call_lock" })
  })

  test("an abort while waiting rejects with the AbortError and holds nothing", async () => {
    const holder = lock.acquire()
    const controller = new AbortController()
    const waiting = waitForCallLock(lock.path, {
      waitMs: 5_000,
      pollMs: 10,
      signal: controller.signal,
    })
    setTimeout(() => controller.abort(), 30)
    const error = await rejected(waiting)

    expect((error as Error).name).toBe("AbortError")
    holder()
    const release = tryCallLock(lock.path)
    expect(release).toBeDefined()
    release?.()
  })

  test("an already aborted signal rejects before the lock is tried", async () => {
    const controller = new AbortController()
    controller.abort()
    const error = await rejected(waitForCallLock(lock.path, { waitMs: 5_000, signal: controller.signal }))

    expect((error as Error).name).toBe("AbortError")
    const release = tryCallLock(lock.path)
    expect(release).toBeDefined()
    release?.()
  })
})
