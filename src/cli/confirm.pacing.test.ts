import { afterEach, describe, expect, test } from "bun:test"
import { CLOCK_START, jsonReply } from "../core/substack/client.testing"
import { tryCallLock } from "../core/substack/call-lock"
import { cleanUpPaced } from "../core/substack/paced-call.testing"
import { MINUTE_MS, iso } from "../core/substack/pacing.testing"
import { EXIT_FAILED, EXIT_OK } from "./command-io"
import {
  CODE,
  COMPLETE_PATH,
  START_PATH,
  TAKEN,
  WRONG_CODE_REPLY,
  confirmFixture,
  confirmOn,
  sentTo,
  typing,
} from "./confirm.testing"
import { MUST_NOT_READ, leaks } from "./login.testing"

afterEach(cleanUpPaced)

/** A rate limit that asks for ten minutes. */
const TOO_MANY = { status: 429, headers: { "retry-after": String(10 * 60) } }

describe("confirm and the account's pacing", () => {
  test("counts the start and the code as two writes, and no read", async () => {
    const fixture = await confirmFixture()

    const run = await confirmOn(fixture, [], { readStdin: typing(CODE).readStdin })

    expect(run.code).toBe(EXIT_OK)
    const state = await fixture.state()
    expect(state.writes).toEqual([CLOCK_START, CLOCK_START + 3000])
    expect(state.reads).toEqual([])
    expect(state.refused).toBeNull()
  })

  test("keeps the gap between the two calls, and not inside the first", async () => {
    const fixture = await confirmFixture()

    await confirmOn(fixture, [], { readStdin: typing(CODE).readStdin })

    expect(fixture.sleeps).toEqual([3000])
  })

  test("each try is a call of its own, a gap apart", async () => {
    const fixture = await confirmFixture({ complete: [WRONG_CODE_REPLY, WRONG_CODE_REPLY, TAKEN] })

    const run = await confirmOn(fixture, [], { isTTY: true, readStdin: typing("000000", "000001", CODE).readStdin })

    expect(run.code).toBe(EXIT_OK)
    expect(fixture.sleeps).toEqual([3000, 3000, 3000])
    expect((await fixture.state()).writes).toHaveLength(4)
  })

  test("the gap is the setting's", async () => {
    const fixture = await confirmFixture()

    await confirmOn(fixture, [], {
      env: { SUBSTACK_TOOLS_CALL_GAP_SECONDS: "10" },
      readStdin: typing(CODE).readStdin,
    })

    expect(fixture.sleeps).toEqual([10_000])
  })

  test("the typing happens outside any call, with the account's lock free", async () => {
    const fixture = await confirmFixture()
    let lockWasFree = false
    const readStdin = async (): Promise<string> => {
      const release = tryCallLock(fixture.paths.lock)
      lockWasFree = release !== null
      release?.()
      return CODE
    }

    const run = await confirmOn(fixture, [], { readStdin })

    expect(run.code).toBe(EXIT_OK)
    expect(lockWasFree).toBe(true)
  })

  test("a cap on writes that is reached after the start keeps the code unsent", async () => {
    const fixture = await confirmFixture()

    const run = await confirmOn(fixture, [], {
      env: { SUBSTACK_TOOLS_WRITES_PER_DAY: "1" },
      readStdin: typing(CODE).readStdin,
    })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toContain("already made its 1 writes for the last 24 hours")
    expect(run.stderr).toEndWith("Nothing was sent to Substack.\n")
    expect(sentTo(fixture, START_PATH)).toHaveLength(1)
    expect(sentTo(fixture, COMPLETE_PATH)).toEqual([])
    expect(leaks(run, [CODE])).toBe(false)
  })

  test("a cap that is already reached sends nothing and reads nothing", async () => {
    const fixture = await confirmFixture()
    await fixture.seed({ writes: [CLOCK_START - 1000] })

    const run = await confirmOn(fixture, [], {
      env: { SUBSTACK_TOOLS_WRITES_PER_DAY: "1" },
      readStdin: MUST_NOT_READ,
    })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toContain("already made its 1 writes for the last 24 hours")
    expect(fixture.server.requests).toEqual([])
  })

  test("a rate limit on the start is said, remembered, and neither read nor retried", async () => {
    const fixture = await confirmFixture({ start: jsonReply({}, TOO_MANY) })

    const run = await confirmOn(fixture, [], { readStdin: MUST_NOT_READ })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toContain("is rate limited; do not call it again before")
    expect(sentTo(fixture, START_PATH)).toHaveLength(1)
    expect((await fixture.state()).rate_limited_until).toBe(iso(CLOCK_START + 10 * MINUTE_MS))

    const again = await confirmOn(fixture, [], { readStdin: MUST_NOT_READ })

    expect(again.code).toBe(EXIT_FAILED)
    expect(sentTo(fixture, START_PATH)).toHaveLength(1)
  })

  test("a rate limit on the code is said and is no try that may be repeated", async () => {
    const fixture = await confirmFixture({ complete: [jsonReply({}, TOO_MANY), TAKEN] })
    const input = typing(CODE, CODE)

    const run = await confirmOn(fixture, [], { isTTY: true, readStdin: input.readStdin })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toContain("is rate limited; do not call it again before")
    expect(input.reads()).toBe(1)
    expect(sentTo(fixture, COMPLETE_PATH)).toHaveLength(1)
    expect(leaks(run, [CODE])).toBe(false)
  })

  test("a server error on the code may have been carried out, and is not tried again", async () => {
    const fixture = await confirmFixture({ complete: [jsonReply({ error: "boom" }, { status: 500 }), TAKEN] })

    const run = await confirmOn(fixture, [], { isTTY: true, readStdin: typing(CODE, CODE).readStdin })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toContain("may have been carried out")
    expect(sentTo(fixture, COMPLETE_PATH)).toHaveLength(1)
    expect(leaks(run, [CODE])).toBe(false)
  })

  test("a call that holds the account's lock stops the command once its patience ends", async () => {
    const fixture = await confirmFixture()
    const release = tryCallLock(fixture.paths.lock)!
    try {
      const run = await confirmOn(fixture, [], { lockWaitMs: 0, readStdin: MUST_NOT_READ })

      expect(run.code).toBe(EXIT_FAILED)
      expect(run.stderr).toContain("is still running; try again shortly.")
      expect(fixture.server.requests).toEqual([])
    } finally {
      release()
    }
  })
})
