import { afterEach, describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { tryCallLock } from "../core/substack/call-lock"
import { cleanUpPaced, pacedFixture } from "../core/substack/paced-call.testing"
import { MINUTE_MS } from "../core/substack/pacing.testing"
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE } from "./command-io"
import { COOKIES, MUST_NOT_READ, OTHER_TEXT, answerProfile, leaks, loginOn } from "./login.testing"

afterEach(cleanUpPaced)

describe("login and the account's pacing", () => {
  test("counts the check in pacing.json as one read", async () => {
    const fixture = await pacedFixture()
    answerProfile(fixture)

    const run = await loginOn(fixture, [], { readStdin: async () => COOKIES })

    expect(run.code).toBe(EXIT_OK)
    expect(JSON.parse(await readFile(fixture.paths.pacing, "utf8"))).toMatchObject({
      reads: [fixture.clock.now()],
      writes: [],
      refused: null,
    })
  })

  test("a second login right after the first waits out the gap", async () => {
    const fixture = await pacedFixture()
    answerProfile(fixture)

    await loginOn(fixture, [], { readStdin: async () => COOKIES })
    expect(fixture.sleeps).toEqual([])
    const second = await loginOn(fixture, [], { readStdin: async () => OTHER_TEXT })

    expect(second.code).toBe(EXIT_OK)
    expect(fixture.sleeps).toEqual([3000])
    expect((await fixture.state()).reads).toHaveLength(2)
  })

  test("the gap is the setting's", async () => {
    const fixture = await pacedFixture()
    answerProfile(fixture)
    const env = { SUBSTACK_TOOLS_CALL_GAP_SECONDS: "10" }

    await loginOn(fixture, [], { env, readStdin: async () => COOKIES })
    await loginOn(fixture, [], { env, readStdin: async () => OTHER_TEXT })

    expect(fixture.sleeps).toEqual([10_000])
  })

  test("a reached cap fails without a request and stores nothing", async () => {
    const fixture = await pacedFixture()
    answerProfile(fixture)
    await fixture.seed({ reads: [fixture.clock.now() - MINUTE_MS] })

    const run = await loginOn(fixture, [], {
      env: { SUBSTACK_TOOLS_READS_PER_HOUR: "1" },
      readStdin: async () => COOKIES,
    })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stdout).toBe("")
    expect(run.stderr).toContain("already made its 1 reads for this hour")
    expect(run.stderr).toEndWith("Nothing was sent to Substack. Nothing was stored.\n")
    expect(fixture.server.requests).toEqual([])
    await expect(readFile(fixture.paths.cookies)).rejects.toMatchObject({ code: "ENOENT" })
    expect((await fixture.state()).reads).toHaveLength(1)
  })

  test("a call that holds the account's lock stops the login once its patience ends", async () => {
    const fixture = await pacedFixture()
    answerProfile(fixture)
    const release = tryCallLock(fixture.paths.lock)!
    try {
      const run = await loginOn(fixture, [], { lockWaitMs: 0, readStdin: async () => COOKIES })

      expect(run.code).toBe(EXIT_FAILED)
      expect(run.stderr).toEndWith("is still running; try again shortly. Nothing was stored.\n")
      expect(fixture.server.requests).toEqual([])
    } finally {
      release()
    }
  })

  test.each([
    ["CALL_GAP_SECONDS", "0"],
    ["CALL_GAP_SECONDS", "soon"],
    ["READS_PER_HOUR", "500"],
    ["READS_PER_DAY", "0"],
    ["WRITES_PER_DAY", "51"],
  ])("a bad %s of %j is a usage error that reads, contacts and stores nothing", async (name, value) => {
    const fixture = await pacedFixture()
    answerProfile(fixture)

    const run = await loginOn(fixture, [], {
      env: { [`SUBSTACK_TOOLS_${name}`]: value },
      readStdin: MUST_NOT_READ,
    })

    expect(run.code).toBe(EXIT_USAGE)
    expect(run.stderr).toContain(`SUBSTACK_TOOLS_${name}`)
    expect(leaks(run)).toBe(false)
    expect(fixture.server.requests).toEqual([])
  })

  test("a variable of another setting that is wrong does not stop the login", async () => {
    const fixture = await pacedFixture()
    answerProfile(fixture)

    const run = await loginOn(fixture, [], {
      env: { SUBSTACK_TOOLS_UNATTENDED: "maybe", SUBSTACK_TOOLS_GRANT_KEY: "short" },
      readStdin: async () => COOKIES,
    })

    expect(run.code).toBe(EXIT_OK)
  })
})
