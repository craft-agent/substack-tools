import { afterEach, describe, expect, test } from "bun:test"
import { readFile, readdir } from "node:fs/promises"
import { PROFILE_PATH, isProfileRequest, jsonReply } from "../core/substack/client.testing"
import { cleanUpPaced, pacedFixture, until, type PacedFixture } from "../core/substack/paced-call.testing"
import type { FakeReply } from "../core/substack/transport.testing"
import { EXIT_FAILED, EXIT_OK } from "./command-io"
import { signedInAccount } from "./commands.testing"
import { COOKIES, OTHER_TEXT, answerProfile, leaks, loginOn } from "./login.testing"

afterEach(cleanUpPaced)

const REFUSED =
  "substack-tools-cli: Substack did not accept these cookies, so nothing was stored. Sign in to substack.com in the browser again and copy the cookies afresh.\n"

/** A fixture whose account holds cookies already, and a fake server that answers every request with `reply`. */
async function signedInFixture(reply: FakeReply): Promise<PacedFixture> {
  const fixture = await pacedFixture()
  await signedInAccount(fixture.stateDir, "default")
  fixture.respond(() => reply)
  return fixture
}

describe("login when Substack refuses the session", () => {
  test("stores nothing, leaves an existing cookie file as it was and says so", async () => {
    const fixture = await signedInFixture({ status: 401, body: "{}" })
    const before = await readFile(fixture.paths.cookies)

    const run = await loginOn(fixture, [], { readStdin: async () => OTHER_TEXT })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stdout).toBe("")
    expect(run.stderr).toBe(REFUSED)
    expect(leaks(run)).toBe(false)
    expect(Buffer.compare(await readFile(fixture.paths.cookies), before)).toBe(0)
    expect(fixture.server.requests.map(({ url }) => url)).toEqual([PROFILE_PATH])
  })

  test("stores no file where there was none", async () => {
    const fixture = await signedInFixture({ status: 401, body: "{}" })

    const run = await loginOn(fixture, ["--account", "fresh"], { readStdin: async () => COOKIES })

    expect(run.code).toBe(EXIT_FAILED)
    expect(await readdir(`${fixture.stateDir}/accounts/fresh`)).not.toContain("cookies")
  })

  test("a profile that names nobody is a refused session too", async () => {
    const fixture = await signedInFixture({ body: JSON.stringify({ name: "nobody" }) })

    const run = await loginOn(fixture, [], { readStdin: async () => OTHER_TEXT })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toBe(REFUSED)
  })

  test("the same cookies again are refused from memory, and other cookies are not blocked", async () => {
    const fixture = await signedInFixture({ status: 401, body: "{}" })
    await loginOn(fixture, [], { readStdin: async () => OTHER_TEXT })
    const requests = fixture.server.requests.length

    const again = await loginOn(fixture, [], { readStdin: async () => OTHER_TEXT })
    answerProfile(fixture)
    const fresh = await loginOn(fixture, [], { readStdin: async () => COOKIES })

    expect(again.code).toBe(EXIT_FAILED)
    expect(again.stderr).toBe(REFUSED)
    expect(fixture.server.requests.length).toBe(requests + 1)
    expect(fresh.code).toBe(EXIT_OK)
    expect(await readFile(fixture.paths.cookies, "utf8")).toBe(`${COOKIES}\n`)
  })

  test("a refusal is counted as a read", async () => {
    const fixture = await signedInFixture({ status: 401, body: "{}" })

    await loginOn(fixture, [], { readStdin: async () => OTHER_TEXT })

    expect((await fixture.state()).reads).toEqual([fixture.clock.now()])
  })
})

describe("login when the check fails for another reason", () => {
  test("a rate limit stores nothing and says what it was told, with the stored-nothing note", async () => {
    const fixture = await signedInFixture({ status: 429, headers: { "retry-after": "120" }, body: "{}" })
    const before = await readFile(fixture.paths.cookies)

    const run = await loginOn(fixture, [], { readStdin: async () => OTHER_TEXT })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stdout).toBe("")
    expect(run.stderr).toMatch(
      /^substack-tools-cli: substack\.com\/api\/v1\/user\/profile\/self is rate limited; .* Nothing was stored\.\n$/,
    )
    expect(Buffer.compare(await readFile(fixture.paths.cookies), before)).toBe(0)
    expect((await fixture.state()).rate_limited_until).not.toBeNull()
  })

  test("a rate limit that Substack asked for blocks the next login without a request", async () => {
    const fixture = await signedInFixture({ status: 429, body: "{}" })
    await loginOn(fixture, [], { readStdin: async () => OTHER_TEXT })
    const requests = fixture.server.requests.length

    const run = await loginOn(fixture, [], { readStdin: async () => COOKIES })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toContain("Substack asked not to be called until")
    expect(run.stderr).toEndWith("Nothing was stored.\n")
    expect(fixture.server.requests.length).toBe(requests)
  })

  test("a bot-protection challenge stores nothing and asks to try again", async () => {
    const fixture = await signedInFixture({ status: 403, headers: { "cf-mitigated": "challenge" }, body: "{}" })
    const before = await readFile(fixture.paths.cookies)

    const run = await loginOn(fixture, [], { readStdin: async () => OTHER_TEXT })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toMatch(
      /^substack-tools-cli: The cookies could not be checked: .*bot-protection challenge.* Nothing was stored; try again\.\n$/,
    )
    expect(Buffer.compare(await readFile(fixture.paths.cookies), before)).toBe(0)
  })

  test("a server error stores nothing and asks to try again", async () => {
    const fixture = await signedInFixture({ status: 500, body: "{}" })

    const run = await loginOn(fixture, [], { readStdin: async () => OTHER_TEXT })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toContain("The cookies could not be checked: ")
    expect(run.stderr).toEndWith(" Nothing was stored; try again.\n")
    expect(await readFile(fixture.paths.cookies, "utf8")).toBe(`${COOKIES}\n`)
  })

  test("a hung check that is cancelled stores nothing and says it was cancelled", async () => {
    const fixture = await signedInFixture({ hang: true })
    const controller = new AbortController()
    const running = loginOn(fixture, [], { readStdin: async () => OTHER_TEXT, signal: controller.signal })
    await until(() => fixture.server.requests.length > 0)

    controller.abort()
    const run = await running

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toBe("substack-tools-cli: Cancelled.\n")
    expect(await readFile(fixture.paths.cookies, "utf8")).toBe(`${COOKIES}\n`)
  })
})

describe("login and what Substack echoes", () => {
  test.each([401, 403, 429, 500])("a %s that echoes the cookie header in its body shows none of it", async (status) => {
    const fixture = await pacedFixture()
    fixture.respond((request) => ({
      status,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ error: `unknown session ${request.headers.cookie}`, cookie: request.headers.cookie }),
    }))

    const run = await loginOn(fixture, [], { readStdin: async () => OTHER_TEXT })

    expect(run.code).toBe(EXIT_FAILED)
    expect(leaks(run)).toBe(false)
  })

  test("a profile that echoes the cookie header in a field shows none of it", async () => {
    const fixture = await pacedFixture()
    fixture.respond((request) =>
      isProfileRequest(request) ? jsonReply({ id: 7, name: request.headers.cookie }) : jsonReply({}),
    )

    const run = await loginOn(fixture, [], { readStdin: async () => COOKIES })

    expect(run.code).toBe(EXIT_OK)
    expect(run.stdout).toContain("[masked]")
    expect(leaks(run)).toBe(false)
  })
})
