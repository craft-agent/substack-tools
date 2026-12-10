import { afterEach, describe, expect, test } from "bun:test"
import { FAKE_SID, jsonReply } from "../core/substack/client.testing"
import { membership, ownMembership, profileWith } from "../core/substack/own-publication.testing"
import { cleanUpPaced, pacedFixture } from "../core/substack/paced-call.testing"
import { tempStateDir } from "../core/substack/pacing.testing"
import { STATE_DIR_FLAG } from "./command-args"
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE } from "./command-io"
import { signedInAccount } from "./commands.testing"
import {
  CODE,
  COMPLETE_PATH,
  OWN_HOST,
  PROFILE_LINE,
  START_PATH,
  answerConfirmation,
  confirmFixture,
  confirmOn,
  seen,
  typing,
} from "./confirm.testing"
import { COOKIES, MUST_NOT_READ, leaks } from "./login.testing"

afterEach(cleanUpPaced)

/** The profile of an account that owns the primary publication and `letter5`, and is only a contributor to `letter6`. */
const SEVERAL = profileWith([ownMembership(), membership(5), membership(6, { role: "contributor" })])

describe("confirm and the account", () => {
  test("an account that is not set up is refused before anything is read or sent", async () => {
    const fixture = await confirmFixture()

    const run = await confirmOn(fixture, [STATE_DIR_FLAG, await tempStateDir()], { readStdin: MUST_NOT_READ })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stdout).toBe("")
    expect(run.stderr).toBe(
      'substack-tools-cli: Substack account "default" was not found; no Substack account is set up yet.\n',
    )
    expect(fixture.server.requests).toEqual([])
  })

  test("an account that is not among the set up ones is named", async () => {
    const fixture = await confirmFixture()

    const run = await confirmOn(fixture, ["--account", "work"], { readStdin: MUST_NOT_READ })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toContain('Substack account "work" was not found; known accounts: default.')
    expect(fixture.server.requests).toEqual([])
  })

  test("--account names the label, in either form of the flag", async () => {
    const fixture = await confirmFixture()
    await signedInAccount(fixture.stateDir, "work")

    const spaced = await confirmOn(fixture, ["--account", "work"], { readStdin: typing(CODE).readStdin })
    const equals = await confirmOn(fixture, ["--account=work"], { readStdin: typing(CODE).readStdin })

    expect(spaced.code).toBe(EXIT_OK)
    expect(spaced.stdout).toContain('account "work"')
    expect(equals.code).toBe(EXIT_OK)
    expect(equals.stdout).toContain('account "work"')
  })

  test("the cookies come from the account's variable when it is set", async () => {
    const fixture = await pacedFixture()
    answerConfirmation(fixture)

    const run = await confirmOn(fixture, [], {
      env: { SUBSTACK_TOOLS_COOKIES_DEFAULT: COOKIES },
      readStdin: typing(CODE).readStdin,
    })

    expect(run.code).toBe(EXIT_OK)
    for (const request of fixture.server.requests) expect(request.headers.cookie).toBe(COOKIES)
  })

  test("an account without cookies is told how to store them, and nothing is read or sent", async () => {
    const fixture = await pacedFixture()
    answerConfirmation(fixture)

    const run = await confirmOn(fixture, [], { readStdin: MUST_NOT_READ })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toContain('No cookies for account "default"')
    expect(run.stderr).toContain("login --account default")
    expect(fixture.server.requests).toEqual([])
  })
})

describe("confirm and the publication", () => {
  test("starts on the primary own publication when none is named, and says nothing of the others", async () => {
    const fixture = await confirmFixture({ profile: SEVERAL })

    const run = await confirmOn(fixture, [], { readStdin: typing(CODE).readStdin })

    expect(run.code).toBe(EXIT_OK)
    expect(seen(fixture)).toEqual([PROFILE_LINE, `POST ${OWN_HOST}${START_PATH}`, `POST ${OWN_HOST}${COMPLETE_PATH}`])
  })

  test.each([
    ["--publication", ["--publication", "letter5"]],
    ["--publication=", ["--publication=letter5.substack.com"]],
    ["--publication with a URL", ["--publication", "https://letter5.substack.com/p/anything"]],
  ])("%s names another publication of the account, and both requests go to its host", async (_name, argv) => {
    const fixture = await confirmFixture({ profile: SEVERAL })

    const run = await confirmOn(fixture, argv, { readStdin: typing(CODE).readStdin })

    expect(run.code).toBe(EXIT_OK)
    expect(seen(fixture)).toEqual([
      PROFILE_LINE,
      `POST letter5.substack.com${START_PATH}`,
      `POST letter5.substack.com${COMPLETE_PATH}`,
    ])
  })

  test("a publication that is not the account's is refused after the profile, and nothing is read", async () => {
    const fixture = await confirmFixture({ profile: SEVERAL })

    const run = await confirmOn(fixture, ["--publication", "someone.substack.com"], { readStdin: MUST_NOT_READ })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toBe("substack-tools-cli: The account has no publication by that name.\n")
    expect(seen(fixture)).toEqual([PROFILE_LINE])
  })

  test("a publication the account is only a contributor to is refused too", async () => {
    const fixture = await confirmFixture({ profile: SEVERAL })

    const run = await confirmOn(fixture, ["--publication", "letter6"], { readStdin: MUST_NOT_READ })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toContain("The account is not admin of that publication")
    expect(seen(fixture)).toEqual([PROFILE_LINE])
  })

  test.each([
    ["no publication at all", profileWith([], { primaryPublication: null })],
    [
      "only a publication it does not own",
      profileWith([membership(6, { role: "contributor" })], { primaryPublication: null }),
    ],
  ])("%s goes to substack.com", async (_name, profile) => {
    const fixture = await confirmFixture({ profile })

    const run = await confirmOn(fixture, [], { readStdin: typing(CODE).readStdin })

    expect(run.code).toBe(EXIT_OK)
    expect(seen(fixture)).toEqual([PROFILE_LINE, `POST substack.com${START_PATH}`, `POST substack.com${COMPLETE_PATH}`])
  })

  test("a publication that is named is never replaced by substack.com when the account owns none", async () => {
    const fixture = await confirmFixture({ profile: profileWith([], { primaryPublication: null }) })

    const run = await confirmOn(fixture, ["--publication", "ann"], { readStdin: MUST_NOT_READ })

    expect(run.code).toBe(EXIT_FAILED)
    expect(seen(fixture)).toEqual([PROFILE_LINE])
  })
})

describe("confirm arguments", () => {
  test.each([
    ["an unknown flag", ["--unknown"]],
    ["the code", [CODE]],
    ["a code flag", ["--code", CODE]],
    ["a code flag with a value", [`--code=${CODE}`]],
    ["a pacing flag", ["--call-gap-seconds=1"]],
    ["a stray word", ["work"]],
    ["an account without a value", ["--account"]],
    ["an invalid label", ["--account", "Work"]],
    ["the code as the label", ["--account", `Code-${CODE}`]],
    ["a publication without a value", ["--publication"]],
    ["a person as the publication", ["--publication", "@ada"]],
    ["a state directory without a value", [STATE_DIR_FLAG]],
  ])("%s is a usage error that reads and contacts nothing", async (_name, argv) => {
    const fixture = await confirmFixture()

    const run = await confirmOn(fixture, argv, { readStdin: MUST_NOT_READ })

    expect(run.code).toBe(EXIT_USAGE)
    expect(run.stdout).toBe("")
    expect(leaks(run, [CODE, ...argv.filter((word) => !word.startsWith("--") && word.length > 3)])).toBe(false)
    expect(fixture.server.requests).toEqual([])
  })

  test("an argument that is left over says the code is read from standard input", async () => {
    const fixture = await confirmFixture()

    const run = await confirmOn(fixture, [CODE], { readStdin: MUST_NOT_READ })

    expect(run.stderr).toBe(
      "substack-tools-cli: Confirm accepts only --account, --publication and --state-dir; the code is read from standard input, never from an argument.\n",
    )
  })

  test("the cookie string pasted as the label is not repeated", async () => {
    const fixture = await confirmFixture()

    const run = await confirmOn(fixture, ["--account", COOKIES], { readStdin: MUST_NOT_READ })

    expect(run.stderr).toContain("Invalid label:")
    expect(run.stderr).not.toContain(FAKE_SID)
  })

  test("a bad pacing variable is a usage error that reads and contacts nothing", async () => {
    const fixture = await confirmFixture()

    const run = await confirmOn(fixture, [], {
      env: { SUBSTACK_TOOLS_CALL_GAP_SECONDS: "soon" },
      readStdin: MUST_NOT_READ,
    })

    expect(run.code).toBe(EXIT_USAGE)
    expect(run.stderr).toContain("SUBSTACK_TOOLS_CALL_GAP_SECONDS")
    expect(fixture.server.requests).toEqual([])
  })
})

describe("cancelling confirm", () => {
  test("before the start sends nothing", async () => {
    const fixture = await confirmFixture()
    const controller = new AbortController()
    controller.abort()

    const run = await confirmOn(fixture, [], { readStdin: MUST_NOT_READ, signal: controller.signal })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toBe("substack-tools-cli: Cancelled.\n")
    expect(fixture.server.requests).toEqual([])
  })

  test("while the code is typed leaves the start sent and the code unsent", async () => {
    const fixture = await confirmFixture()
    const controller = new AbortController()
    const readStdin = async (): Promise<string> => {
      controller.abort()
      controller.signal.throwIfAborted()
      return CODE
    }

    const run = await confirmOn(fixture, [], { readStdin, signal: controller.signal })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toEndWith("substack-tools-cli: Cancelled.\n")
    expect(run.stdout).toBe("")
    expect(seen(fixture)).toEqual([PROFILE_LINE, `POST ${OWN_HOST}${START_PATH}`])
    expect(leaks(run, [CODE])).toBe(false)
  })

  test("between a refused code and the next try sends no more", async () => {
    const fixture = await confirmFixture({ complete: [jsonReply({ error: "no" })] })
    const controller = new AbortController()
    let reads = 0
    const readStdin = async (): Promise<string> => {
      if (reads++ === 1) controller.abort()
      return "000000"
    }

    const run = await confirmOn(fixture, [], { isTTY: true, readStdin, signal: controller.signal })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toEndWith("substack-tools-cli: Cancelled.\n")
    expect(seen(fixture).filter((line) => line.endsWith(COMPLETE_PATH))).toHaveLength(1)
  })
})
