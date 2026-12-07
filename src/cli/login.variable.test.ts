import { afterEach, describe, expect, test } from "bun:test"
import { readFile, readdir } from "node:fs/promises"
import { PROFILE_PATH } from "../core/substack/client.testing"
import { cleanUpPaced, pacedFixture } from "../core/substack/paced-call.testing"
import { EXIT_FAILED, EXIT_OK } from "./command-io"
import { signedInAccount } from "./commands.testing"
import { COOKIES, MUST_NOT_READ, OTHER_TEXT, answerProfile, leaks, loginOn } from "./login.testing"

afterEach(cleanUpPaced)

const DEFAULT_VARIABLE = "SUBSTACK_TOOLS_COOKIES_DEFAULT"

describe("login with the variable set", () => {
  test("checks the variable's cookies, stores nothing and never reads standard input", async () => {
    const fixture = await pacedFixture()
    answerProfile(fixture)

    const run = await loginOn(fixture, [], { env: { [DEFAULT_VARIABLE]: ` ${COOKIES} ` }, readStdin: MUST_NOT_READ })

    expect(run.code).toBe(EXIT_OK)
    expect(run.stdout).toBe(
      `Signed in to Substack as Ada Lovelace (@ada). Account "default" uses ${DEFAULT_VARIABLE}; nothing was stored.\n`,
    )
    expect(run.stderr).toBe("")
    expect(leaks(run)).toBe(false)
    expect(await readdir(fixture.paths.dir)).not.toContain("cookies")
    expect(fixture.server.requests.map(({ url }) => url)).toEqual([PROFILE_PATH])
    expect(fixture.server.requests[0]!.headers.cookie).toBe(COOKIES)
  })

  test("the label picks the variable", async () => {
    const fixture = await pacedFixture()
    answerProfile(fixture)

    const run = await loginOn(fixture, ["--account", "my_acct1"], {
      env: { SUBSTACK_TOOLS_COOKIES_MY_ACCT1: COOKIES },
      readStdin: MUST_NOT_READ,
    })

    expect(run.code).toBe(EXIT_OK)
    expect(run.stdout).toContain("SUBSTACK_TOOLS_COOKIES_MY_ACCT1")
    expect(await readdir(fixture.stateDir + "/accounts")).toContain("my_acct1")
  })

  test("an existing cookie file is left alone and its cookies are not the ones checked", async () => {
    const fixture = await pacedFixture()
    answerProfile(fixture)
    await signedInAccount(fixture.stateDir, "default")

    const run = await loginOn(fixture, [], { env: { [DEFAULT_VARIABLE]: OTHER_TEXT }, readStdin: MUST_NOT_READ })

    expect(run.code).toBe(EXIT_OK)
    expect(await readFile(fixture.paths.cookies, "utf8")).toBe(`${COOKIES}\n`)
    expect(fixture.server.requests[0]!.headers.cookie).toBe(OTHER_TEXT)
  })

  test("a blank variable counts as unset, so standard input is read", async () => {
    const fixture = await pacedFixture()
    answerProfile(fixture)

    const run = await loginOn(fixture, [], { env: { [DEFAULT_VARIABLE]: "   " }, readStdin: async () => COOKIES })

    expect(run.code).toBe(EXIT_OK)
    expect(run.stdout).toContain("The cookies are stored")
    expect(await readFile(fixture.paths.cookies, "utf8")).toBe(`${COOKIES}\n`)
  })

  test("a variable without substack.sid fails without reading standard input or contacting Substack", async () => {
    const fixture = await pacedFixture()
    answerProfile(fixture)

    const run = await loginOn(fixture, [], {
      env: { [DEFAULT_VARIABLE]: "substack.lli=lliwithoutsession123" },
      readStdin: MUST_NOT_READ,
    })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stdout).toBe("")
    expect(run.stderr).toBe(
      `substack-tools-cli: \`${DEFAULT_VARIABLE}\` must contain substack.sid=…, as a browser holds it for substack.com.\n`,
    )
    expect(leaks(run, ["lliwithoutsession123"])).toBe(false)
    expect(fixture.server.requests).toEqual([])
  })
})
