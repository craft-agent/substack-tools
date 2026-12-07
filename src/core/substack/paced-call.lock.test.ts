import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { CLOCK_START, toolError } from "./client.testing"
import { ANSWER, READ_URL, cleanUpPaced, pacedFixture, until } from "./paced-call.testing"
import { MINUTE_MS, iso } from "./pacing.testing"
import { rejected } from "./transport.testing"

afterEach(cleanUpPaced)

const TIGHT_LOCK_WAIT_MS = 1

/** A promise a test settles by hand. */
function gate(): { open(): void; opened: Promise<void> } {
  let open!: () => void
  const opened = new Promise<void>((resolve) => (open = resolve))
  return { open, opened }
}

describe("pacedCall's lock", () => {
  test("a second call for the same label waits for the first, and both are counted", async () => {
    const fixture = await pacedFixture()
    const held = gate()
    const events: string[] = []

    const first = fixture.run(async (client) => {
      events.push("first starts")
      await client.get(READ_URL)
      await held.opened
      events.push("first ends")
    })
    await until(() => events.length > 0)
    const second = fixture.run(async (client) => {
      events.push("second starts")
      await client.get(READ_URL)
      events.push("second ends")
    })
    await until(() => fixture.sleeps.length > 0)
    expect(events).toEqual(["first starts"])

    held.open()
    await Promise.all([first, second])
    expect(events).toEqual(["first starts", "first ends", "second starts", "second ends"])
    expect((await fixture.state()).reads).toHaveLength(2)
  })

  test("a lock held past lockWaitMs fails as rate_limited, with no request", async () => {
    const fixture = await pacedFixture()
    const held = gate()
    let started = false
    const first = fixture.run(async () => {
      started = true
      await held.opened
    })
    await until(() => started)

    const error = await toolError(fixture.read({ lockWaitMs: TIGHT_LOCK_WAIT_MS }))
    expect(error.code).toBe("rate_limited")
    expect(error.details).toEqual({ reason: "call_lock" })
    expect(fixture.server.requests).toEqual([])

    held.open()
    await first
  })

  test("the lock is free again after a call that threw, a refusal and an abort in the gap", async () => {
    const fixture = await pacedFixture()
    const boom = new Error("boom")
    expect(await rejected(fixture.run(() => Promise.reject(boom)))).toBe(boom)
    expect(await fixture.read({ lockWaitMs: 0 })).toEqual(ANSWER)

    await fixture.seed({ rate_limited_until: iso(CLOCK_START + 10 * MINUTE_MS) })
    expect((await toolError(fixture.read())).code).toBe("rate_limited")
    await fixture.seed({ reads: [CLOCK_START] })
    const controller = new AbortController()
    await rejected(fixture.read({ signal: controller.signal, sleep: async () => controller.abort() }))
    expect(await fixture.read({ lockWaitMs: 0 })).toEqual(ANSWER)
  })
})

describe("pacedCall's state file", () => {
  test("a pacing file that cannot be read fails the call as internal_error, with no request", async () => {
    const fixture = await pacedFixture()
    await writeFile(fixture.paths.pacing, "{not json")

    const error = await toolError(fixture.read())
    expect(error.code).toBe("internal_error")
    expect(fixture.server.requests).toEqual([])
    expect(await readFile(fixture.paths.pacing, "utf8")).toBe("{not json")
    await writeFile(fixture.paths.pacing, "{}")
    expect(await fixture.read({ lockWaitMs: 0 })).toEqual(ANSWER)
  })

  test("a call that was made and could not be counted fails, though its run resolved", async () => {
    const fixture = await pacedFixture()
    const error = await rejected(
      fixture.run(async (client) => {
        const answer = await client.get(READ_URL)
        await mkdir(fixture.paths.pacing)
        return answer
      }),
    )
    expect((error as NodeJS.ErrnoException).code).toBe("EISDIR")
    expect(fixture.server.requests).toHaveLength(1)
  })

  test("when the run threw as well, the run's error is the one thrown", async () => {
    const fixture = await pacedFixture()
    const boom = new Error("boom")
    const error = await rejected(
      fixture.run(async (client) => {
        await client.get(READ_URL)
        await mkdir(fixture.paths.pacing)
        throw boom
      }),
    )
    expect(error).toBe(boom)
  })
})
