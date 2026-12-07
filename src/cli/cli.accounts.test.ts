import { afterEach, describe, expect, test } from "bun:test"
import { readFile, readdir } from "node:fs/promises"
import { join } from "node:path"
import { labelPaths } from "../core/substack/labels"
import { cleanUpPaced, pacedFixture } from "../core/substack/paced-call.testing"
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE } from "./command-io"
import { COOKIES, answerProfile } from "./login.testing"
import { cli } from "./testing"

afterEach(cleanUpPaced)

describe("the command line's account commands", () => {
  test("login checks and stores the cookies from standard input and remove deletes the account", async () => {
    const fixture = await pacedFixture()
    answerProfile(fixture)

    const login = await cli(["login", "--account", "work", "--state-dir", fixture.stateDir], COOKIES, {
      now: fixture.clock.now,
      ...fixture.overrides,
    })
    expect(login.code).toBe(EXIT_OK)
    expect(login.stdout).toBe(
      'Signed in to Substack as Ada Lovelace (@ada). The cookies are stored for account "work".\n',
    )
    expect(await readFile(labelPaths(fixture.stateDir, "work").cookies, "utf8")).toBe(`${COOKIES}\n`)

    const remove = await cli(["remove", "--account", "work", "--yes", "--state-dir", fixture.stateDir])
    expect(remove.code).toBe(EXIT_OK)
    expect(remove.stdout).toBe('Removed account "work".\n')
    expect((await readdir(join(fixture.stateDir, "accounts"))).sort()).toEqual(["default"])
  })

  test("they are dispatched before the tool commands: no --cwd, no tool id, no toolsets", async () => {
    const fixture = await pacedFixture()

    const login = await cli(["login", "--state-dir", fixture.stateDir], "", { specs: [] })
    const remove = await cli(["remove", "--account", "gone", "--yes", "--state-dir", fixture.stateDir], "", {
      specs: [],
    })

    expect(login.code).toBe(EXIT_FAILED)
    expect(login.stderr).toContain("substack.sid")
    expect(remove.code).toBe(EXIT_FAILED)
    expect(remove.stderr).toContain('Substack account "gone" was not found')
    expect(login.stdout + remove.stdout).toBe("")
  })

  test("a mistake in them is one plain line on standard error, and a tool option is not theirs", async () => {
    const run = await cli(["login", "--tools", "x"])

    expect(run.code).toBe(EXIT_USAGE)
    expect(run.stdout).toBe("")
    expect(run.stderr).toStartWith("substack-tools-cli: ")
  })

  test("the unknown-command message names them, and list is unchanged", async () => {
    const unknown = await cli(["frobnicate"])

    expect(unknown.code).toBe(EXIT_USAGE)
    expect(unknown.stderr).toContain("login [--account <label>] or remove --account <label>.")
    expect(Array.isArray(JSON.parse((await cli(["list"])).stdout))).toBe(true)
  })
})
