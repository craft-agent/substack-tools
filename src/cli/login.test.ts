import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { PROFILE_PATH, FAKE_SID } from "../core/substack/client.testing"
import { labelPaths } from "../core/substack/labels"
import { cleanUpPaced, pacedFixture } from "../core/substack/paced-call.testing"
import { STATE_DIR_FLAG } from "./command-args"
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE } from "./command-io"
import { signedInAccount } from "./commands.testing"
import { COOKIES, MUST_NOT_READ, OTHER_TEXT, answerProfile, leaks, loginOn } from "./login.testing"

afterEach(cleanUpPaced)

describe("login from standard input", () => {
  test("checks the cookies, then writes them and a newline to the default label's file, mode 600", async () => {
    const fixture = await pacedFixture()
    answerProfile(fixture)

    const run = await loginOn(fixture, [], { readStdin: async () => `  ${COOKIES}\n` })

    const { cookies } = labelPaths(fixture.stateDir, "default")
    expect(run.code).toBe(EXIT_OK)
    expect(await readFile(cookies, "utf8")).toBe(`${COOKIES}\n`)
    expect((await stat(cookies)).mode & 0o777).toBe(0o600)
    expect(run.stdout).toBe(
      'Signed in to Substack as Ada Lovelace (@ada). The cookies are stored for account "default".\n',
    )
    expect(run.stderr).toBe("")
    expect(leaks(run)).toBe(false)
    expect(fixture.server.requests.map(({ method, url }) => `${method} ${url}`)).toEqual([`GET ${PROFILE_PATH}`])
    expect(fixture.server.requests[0]!.headers.cookie).toBe(COOKIES)
  })

  test("replaces an existing cookie file", async () => {
    const fixture = await pacedFixture()
    answerProfile(fixture)
    await signedInAccount(fixture.stateDir, "default")

    const run = await loginOn(fixture, [], { readStdin: async () => OTHER_TEXT })

    expect(run.code).toBe(EXIT_OK)
    expect(await readFile(fixture.paths.cookies, "utf8")).toBe(`${OTHER_TEXT}\n`)
  })

  test("--account names the label, in either form of the flag", async () => {
    const fixture = await pacedFixture()
    answerProfile(fixture)

    const spaced = await loginOn(fixture, ["--account", "work"], { readStdin: async () => COOKIES })
    const equals = await loginOn(fixture, ["--account=other"], { readStdin: async () => COOKIES })

    expect(spaced.code).toBe(EXIT_OK)
    expect(spaced.stdout).toContain('account "work"')
    expect(equals.code).toBe(EXIT_OK)
    expect((await readdir(join(fixture.stateDir, "accounts"))).sort()).toEqual(["default", "other", "work"])
    expect(await readFile(labelPaths(fixture.stateDir, "other").cookies, "utf8")).toBe(`${COOKIES}\n`)
  })

  test("--state-dir decides where the account is kept, ahead of the environment", async () => {
    const fixture = await pacedFixture()
    const fromEnvironment = join(fixture.stateDir, "elsewhere")
    answerProfile(fixture)

    const run = await loginOn(fixture, [], {
      env: { SUBSTACK_TOOLS_STATE_DIR: fromEnvironment },
      readStdin: async () => COOKIES,
    })

    expect(run.code).toBe(EXIT_OK)
    expect(await readFile(fixture.paths.cookies, "utf8")).toBe(`${COOKIES}\n`)
    await expect(stat(fromEnvironment)).rejects.toMatchObject({ code: "ENOENT" })
  })

  test.each([
    ["empty", ""],
    ["blank", "  \n"],
    ["without substack.sid", "substack.lli=lliwithoutsession123"],
    ["with an empty substack.sid", "substack.sid=; substack.lli=lliwithoutsession123"],
  ])("input that is %s is refused, never echoed, and contacts and stores nothing", async (_name, input) => {
    const fixture = await pacedFixture()
    answerProfile(fixture)

    const run = await loginOn(fixture, [], { readStdin: async () => input })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stdout).toBe("")
    expect(run.stderr).toBe(
      "substack-tools-cli: The cookies must contain substack.sid=…, as a browser holds it for substack.com.\n",
    )
    expect(leaks(run, ["lliwithoutsession123"])).toBe(false)
    expect(fixture.server.requests).toEqual([])
    expect(await readdir(fixture.paths.dir)).toEqual([])
  })

  test("a failure after the input was read has the cookies masked out of its message", async () => {
    const fixture = await pacedFixture()
    const stateDir = join(fixture.stateDir, COOKIES)
    await mkdir(stateDir)
    await writeFile(join(stateDir, "accounts"), "in the way")

    const run = await loginOn(fixture, [STATE_DIR_FLAG, stateDir], { readStdin: async () => COOKIES })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toContain("[masked]")
    expect(leaks(run)).toBe(false)
    expect(fixture.server.requests).toEqual([])
  })

  test("cancelling the input says so, contacts nothing and stores nothing", async () => {
    const fixture = await pacedFixture()
    const controller = new AbortController()
    const readStdin = async (): Promise<string> => {
      controller.abort()
      controller.signal.throwIfAborted()
      return COOKIES
    }

    const run = await loginOn(fixture, [], { readStdin, signal: controller.signal })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toBe("substack-tools-cli: Cancelled.\n")
    expect(fixture.server.requests).toEqual([])
    expect(await readdir(fixture.paths.dir)).toEqual([])
  })
})

describe("login arguments", () => {
  test.each([
    ["an unknown flag", ["--unknown"]],
    ["a cookie string", [COOKIES]],
    ["a cookie flag", ["--cookies", COOKIES]],
    ["a cookie flag with a value", [`--cookies=${COOKIES}`]],
    ["a pacing flag", ["--call-gap-seconds=1"]],
    ["a stray word", ["work"]],
    ["an account without a value", ["--account"]],
    ["an invalid label", ["--account", "Work"]],
    ["cookies as the label", ["--account", COOKIES]],
    ["a state directory without a value", [STATE_DIR_FLAG]],
  ])("%s is a usage error that reads, contacts and stores nothing", async (_name, argv) => {
    const fixture = await pacedFixture()
    answerProfile(fixture)

    const run = await loginOn(fixture, argv, { readStdin: MUST_NOT_READ })

    expect(run.code).toBe(EXIT_USAGE)
    expect(run.stdout).toBe("")
    expect(leaks(run)).toBe(false)
    expect(fixture.server.requests).toEqual([])
    expect(await readdir(fixture.paths.dir)).toEqual([])
  })

  test("the cookie string pasted as the label is not repeated", async () => {
    const fixture = await pacedFixture()

    const run = await loginOn(fixture, ["--account", COOKIES], { readStdin: MUST_NOT_READ })

    expect(run.stderr).toContain("Invalid label:")
    expect(run.stderr).not.toContain(FAKE_SID)
  })
})
