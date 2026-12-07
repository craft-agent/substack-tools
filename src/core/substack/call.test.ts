import { afterEach, describe, expect, test } from "bun:test"
import { writeFile } from "node:fs/promises"
import { ToolError } from "../errors"
import { tryCallLock } from "./call-lock"
import { callSubstack } from "./call"
import type { SubstackClient } from "./client"
import { CLOCK_START, FAKE_COOKIE_HEADER, toolError } from "./client.testing"
import { cookieVariable } from "./cookies"
import { ensureLabelDir } from "./labels"
import { ANSWER, ENV_PREFIX, READ_URL, WRITE_URL, cleanUpPaced, contextFor, pacedFixture } from "./paced-call.testing"
import { tempStateDir } from "./pacing.testing"
import { rejected } from "./transport.testing"

afterEach(cleanUpPaced)

const FILE_COOKIES = "substack.sid=filesid0123456789abcdef"
const OWNER_ONLY = 0o600

const ping = (client: SubstackClient) => client.get(READ_URL)

describe("callSubstack", () => {
  test("runs the call for the only label and returns the label with the result", async () => {
    const fixture = await pacedFixture()
    const answer = await callSubstack(contextFor(fixture), { kind: "read" }, ping, fixture.overrides)
    expect(answer).toEqual({ account: "default", result: ANSWER })
    expect(fixture.server.requests).toHaveLength(1)
    expect(fixture.server.requests[0]?.headers.cookie).toBe(FAKE_COOKIE_HEADER)
    expect(await fixture.state()).toMatchObject({ reads: [CLOCK_START], writes: [] })
  })

  test("a write is counted as a write", async () => {
    const fixture = await pacedFixture()
    const { result } = await callSubstack(
      contextFor(fixture),
      { kind: "write" },
      (client) => client.send("POST", WRITE_URL, {}),
      fixture.overrides,
    )
    expect(result).toEqual(ANSWER)
    expect(await fixture.state()).toMatchObject({ reads: [], writes: [CLOCK_START] })
  })

  test("a run that throws its own error passes it through unchanged", async () => {
    const fixture = await pacedFixture()
    const failures = [
      new Error("plain"),
      new ToolError("not_found", "no such post"),
      new ToolError("rate_limited", "slow"),
    ]
    for (const failure of failures) {
      const error = await rejected(
        callSubstack(contextFor(fixture), { kind: "read" }, () => Promise.reject(failure), fixture.overrides),
      )
      expect(error).toBe(failure)
    }
  })
})

describe("callSubstack picks the account", () => {
  test("`account` names the label among several, and leaving it out then fails and lists them", async () => {
    const fixture = await pacedFixture()
    await ensureLabelDir(fixture.stateDir, "work")
    const env = {
      [cookieVariable(ENV_PREFIX, "default")]: FAKE_COOKIE_HEADER,
      [cookieVariable(ENV_PREFIX, "work")]: FILE_COOKIES,
    }
    const ctx = contextFor(fixture, { env })

    expect((await callSubstack(ctx, { kind: "read", account: "work" }, ping, fixture.overrides)).account).toBe("work")
    expect(fixture.server.requests[0]?.headers.cookie).toBe(FILE_COOKIES)

    const several = await toolError(callSubstack(ctx, { kind: "read" }, ping, fixture.overrides))
    expect(several).toMatchObject({ code: "invalid_argument", details: { known_accounts: ["default", "work"] } })
    const unknown = await toolError(callSubstack(ctx, { kind: "read", account: "other" }, ping, fixture.overrides))
    expect(unknown.code).toBe("not_found")
    expect(fixture.server.requests).toHaveLength(1)
  })

  test("with no label set up it is not_found and nothing runs", async () => {
    const fixture = await pacedFixture()
    const stateDir = await tempStateDir()
    const error = await toolError(
      callSubstack(contextFor(fixture, { stateDir }), { kind: "read" }, ping, fixture.overrides),
    )
    expect(error).toMatchObject({ code: "not_found", message: "No Substack account is set up yet." })
    expect(fixture.server.requests).toEqual([])
  })
})

describe("callSubstack takes the cookies", () => {
  test("from the variable, which wins over the file", async () => {
    const fixture = await pacedFixture()
    await writeFile(fixture.paths.cookies, FILE_COOKIES, { mode: OWNER_ONLY })
    await callSubstack(contextFor(fixture), { kind: "read" }, ping, fixture.overrides)
    expect(fixture.server.requests[0]?.headers.cookie).toBe(FAKE_COOKIE_HEADER)
  })

  test("from the cookie file when the variable is not set", async () => {
    const fixture = await pacedFixture()
    await writeFile(fixture.paths.cookies, FILE_COOKIES, { mode: OWNER_ONLY })
    await callSubstack(contextFor(fixture, { env: {} }), { kind: "read" }, ping, fixture.overrides)
    expect(fixture.server.requests[0]?.headers.cookie).toBe(FILE_COOKIES)
  })
})

describe("callSubstack takes what it needs from the context", () => {
  test("without a runtime or an absolute state directory it fails as internal_error", async () => {
    const fixture = await pacedFixture()
    const { runtime: _runtime, ...withoutRuntime } = contextFor(fixture)
    const without = await toolError(callSubstack(withoutRuntime, { kind: "read" }, ping, fixture.overrides))
    expect(without).toMatchObject({
      code: "internal_error",
      message: "Substack calls require a runtime and an absolute state directory.",
    })
    const relative = await toolError(callSubstack(contextFor(fixture, { stateDir: "state" }), { kind: "read" }, ping))
    expect(relative.code).toBe("internal_error")
  })

  test("the pacing settings among the options reach the call", async () => {
    const fixture = await pacedFixture()
    const ctx = contextFor(fixture, { options: { call_gap_seconds: 10, reads_per_hour: 2 } })
    await callSubstack(ctx, { kind: "read" }, ping, fixture.overrides)
    await callSubstack(ctx, { kind: "read" }, ping, fixture.overrides)
    expect(fixture.sleeps).toEqual([10_000])

    const error = await toolError(callSubstack(ctx, { kind: "read" }, ping, fixture.overrides))
    expect(error.details).toMatchObject({ reason: "reads_per_hour", limit: 2 })
  })

  test("the signal reaches the call, and the overrides reach the lock", async () => {
    const fixture = await pacedFixture()
    await callSubstack(contextFor(fixture), { kind: "read" }, ping, fixture.overrides)
    const controller = new AbortController()
    const aborting = { ...fixture.overrides, sleep: async () => controller.abort() }
    const aborted = await rejected(
      callSubstack(contextFor(fixture, { signal: controller.signal }), { kind: "read" }, ping, aborting),
    )
    expect((aborted as Error).name).toBe("AbortError")

    const release = tryCallLock(fixture.paths.lock)
    try {
      const held = await toolError(
        callSubstack(contextFor(fixture), { kind: "read" }, ping, { ...fixture.overrides, lockWaitMs: 1 }),
      )
      expect(held.details).toEqual({ reason: "call_lock" })
    } finally {
      release?.()
    }
    expect(fixture.server.requests).toHaveLength(1)
  })
})
