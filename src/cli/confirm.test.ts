import { afterEach, describe, expect, test } from "bun:test"
import { cleanUpPaced } from "../core/substack/paced-call.testing"
import { jsonReply } from "../core/substack/client.testing"
import { EXIT_FAILED, EXIT_OK } from "./command-io"
import {
  COMPLETE_PATH,
  CODE,
  OWN_HOST,
  PROFILE_LINE,
  REAUTHENTICATION_REPLY,
  START_PATH,
  TAKEN,
  TOTP_START,
  WRONG_CODE_REPLY,
  confirmFixture,
  confirmOn,
  seen,
  sentTo,
  typing,
} from "./confirm.testing"
import { COOKIES, MUST_NOT_READ, leaks } from "./login.testing"

afterEach(cleanUpPaced)

const CONFIRMED = 'Substack confirmed account "default". What it refused for want of this can be tried again.\n'

const USED_UP = "substack-tools-cli: Substack did not take the code. Run the command again for a new one.\n"

/** Whether anything of the cookies or of the codes the tests type shows in what the command said. */
const leaksAny = (run: Parameters<typeof leaks>[0]) => leaks(run, [CODE, "000000", "123 456"])

describe("confirm from standard input", () => {
  test("starts the confirmation on the publication's host, then sends the typed code", async () => {
    const fixture = await confirmFixture()
    const input = typing(`${CODE}\n`)

    const run = await confirmOn(fixture, [], { readStdin: input.readStdin })

    expect(run.code).toBe(EXIT_OK)
    expect(run.stdout).toBe(CONFIRMED)
    expect(run.stderr).toBe('Substack sent a code to the email address of account "default".\n')
    expect(seen(fixture)).toEqual([PROFILE_LINE, `POST ${OWN_HOST}${START_PATH}`, `POST ${OWN_HOST}${COMPLETE_PATH}`])
    expect(sentTo(fixture, START_PATH)[0]!.body).toBe("{}")
    expect(JSON.parse(sentTo(fixture, COMPLETE_PATH)[0]!.body)).toEqual({ code: CODE })
    for (const request of fixture.server.requests) expect(request.headers.cookie).toBe(COOKIES)
    expect(input.reads()).toBe(1)
    expect(leaksAny(run)).toBe(false)
  })

  test("says where an authenticator's code comes from, and sends the one typed", async () => {
    const fixture = await confirmFixture({ start: TOTP_START })

    const run = await confirmOn(fixture, [], { readStdin: typing(CODE).readStdin })

    expect(run.code).toBe(EXIT_OK)
    expect(run.stdout).toBe(CONFIRMED)
    expect(run.stderr).toBe('Substack wants the code your authenticator app shows for account "default".\n')
    expect(JSON.parse(sentTo(fixture, COMPLETE_PATH)[0]!.body)).toEqual({ code: CODE })
  })

  test("a session that needs no confirmation is told so, and nothing is read or sent after the start", async () => {
    const fixture = await confirmFixture({ start: jsonReply({}) })

    const run = await confirmOn(fixture, [], { readStdin: MUST_NOT_READ })

    expect(run.code).toBe(EXIT_OK)
    expect(run.stdout).toBe('Substack asks for no confirmation of account "default" now.\n')
    expect(run.stderr).toBe("")
    expect(seen(fixture)).toEqual([PROFILE_LINE, `POST ${OWN_HOST}${START_PATH}`])
  })

  test("white space anywhere in the typed code is removed", async () => {
    const fixture = await confirmFixture()

    const run = await confirmOn(fixture, [], { readStdin: typing(" 123 \t456\r\n").readStdin })

    expect(run.code).toBe(EXIT_OK)
    expect(JSON.parse(sentTo(fixture, COMPLETE_PATH)[0]!.body)).toEqual({ code: CODE })
    expect(leaksAny(run)).toBe(false)
  })

  test("a wrong code on a terminal is typed again, and the start is sent once", async () => {
    const fixture = await confirmFixture({ complete: [WRONG_CODE_REPLY, TAKEN] })
    const input = typing("000000", CODE)

    const run = await confirmOn(fixture, [], { isTTY: true, readStdin: input.readStdin })

    expect(run.code).toBe(EXIT_OK)
    expect(run.stdout).toBe(CONFIRMED)
    expect(run.stderr).toBe(
      'Substack sent a code to the email address of account "default".\n' +
        "substack-tools-cli: Substack did not take that code; 2 more tries.\n",
    )
    expect(input.reads()).toBe(2)
    expect(sentTo(fixture, START_PATH)).toHaveLength(1)
    expect(sentTo(fixture, COMPLETE_PATH).map(({ body }) => JSON.parse(body).code)).toEqual(["000000", CODE])
    expect(leaksAny(run)).toBe(false)
  })

  test("three wrong codes on a terminal use the tries up, counting them down", async () => {
    const fixture = await confirmFixture({ complete: [WRONG_CODE_REPLY] })
    const input = typing("000000", "000001", "000002", CODE)

    const run = await confirmOn(fixture, [], { isTTY: true, readStdin: input.readStdin })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stdout).toBe("")
    expect(run.stderr).toBe(
      'Substack sent a code to the email address of account "default".\n' +
        "substack-tools-cli: Substack did not take that code; 2 more tries.\n" +
        "substack-tools-cli: Substack did not take that code; 1 more try.\n" +
        USED_UP,
    )
    expect(input.reads()).toBe(3)
    expect(sentTo(fixture, START_PATH)).toHaveLength(1)
    expect(sentTo(fixture, COMPLETE_PATH)).toHaveLength(3)
    expect(leaksAny(run)).toBe(false)
  })

  test("a pipe gets one try", async () => {
    const fixture = await confirmFixture({ complete: [WRONG_CODE_REPLY, TAKEN] })
    const input = typing("000000", CODE)

    const run = await confirmOn(fixture, [], { isTTY: false, readStdin: input.readStdin })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toEndWith(USED_UP)
    expect(run.stderr).not.toContain("more tr")
    expect(input.reads()).toBe(1)
    expect(sentTo(fixture, COMPLETE_PATH)).toHaveLength(1)
    expect(leaksAny(run)).toBe(false)
  })

  test("no terminal is known as no terminal", async () => {
    const fixture = await confirmFixture({ complete: [WRONG_CODE_REPLY, TAKEN] })

    const run = await confirmOn(fixture, [], { readStdin: typing("000000", CODE).readStdin })

    expect(run.code).toBe(EXIT_FAILED)
    expect(sentTo(fixture, COMPLETE_PATH)).toHaveLength(1)
  })

  test.each([
    ["nothing", ""],
    ["only white space", " \t\r\n"],
  ])("%s typed sends no second request", async (_name, typed) => {
    const fixture = await confirmFixture()

    const run = await confirmOn(fixture, [], { isTTY: true, readStdin: typing(typed, CODE).readStdin })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stdout).toBe("")
    expect(run.stderr).toEndWith("substack-tools-cli: No code was given, so nothing was sent.\n")
    expect(sentTo(fixture, COMPLETE_PATH)).toEqual([])
    expect(sentTo(fixture, START_PATH)).toHaveLength(1)
  })

  test.each([
    ["letters and symbols", "co!de"],
    ["too short", "123"],
    ["too long", "1".repeat(17)],
  ])("a string that is no code (%s) is refused without a request and ends a pipe's try", async (_name, typed) => {
    const fixture = await confirmFixture()

    const run = await confirmOn(fixture, [], { readStdin: typing(typed, CODE).readStdin })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toEndWith("substack-tools-cli: That is not a code.\n")
    expect(sentTo(fixture, COMPLETE_PATH)).toEqual([])
    expect(leaks(run, [typed])).toBe(false)
  })

  test("a string that is no code counts as a try on a terminal", async () => {
    const fixture = await confirmFixture()
    const input = typing("co!de", CODE)

    const run = await confirmOn(fixture, [], { isTTY: true, readStdin: input.readStdin })

    expect(run.code).toBe(EXIT_OK)
    expect(run.stderr).toContain("substack-tools-cli: That is not a code; 2 more tries.\n")
    expect(sentTo(fixture, COMPLETE_PATH)).toHaveLength(1)
    expect(sentTo(fixture, START_PATH)).toHaveLength(1)
    expect(leaks(run, ["co!de"])).toBe(false)
  })

  test("a string that is no code on the last try ends the run without Substack having said no", async () => {
    const fixture = await confirmFixture({ complete: [WRONG_CODE_REPLY] })

    const run = await confirmOn(fixture, [], { isTTY: true, readStdin: typing("000000", "000001", "co!de").readStdin })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toEndWith("substack-tools-cli: That is not a code.\n")
    expect(sentTo(fixture, COMPLETE_PATH)).toHaveLength(2)
  })

  test.each([
    ["an error body", jsonReply({ error: "Der Code ist falsch.", type: "single" })],
    ["a failure", jsonReply({ success: false })],
    ["the measured 400", WRONG_CODE_REPLY],
  ])("a reply that is %s is a code Substack did not take", async (_name, reply) => {
    const fixture = await confirmFixture({ complete: [reply] })

    const run = await confirmOn(fixture, [], { readStdin: typing(CODE).readStdin })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toEndWith(USED_UP)
    expect(run.stderr).not.toContain("Der Code ist falsch")
  })

  test("a start Substack refuses fails with its message, and neither reads nor asks again", async () => {
    const fixture = await confirmFixture({ start: REAUTHENTICATION_REPLY })

    const run = await confirmOn(fixture, [], { isTTY: true, readStdin: MUST_NOT_READ })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stdout).toBe("")
    expect(run.stderr).toContain("Substack asks the person to confirm that it is them")
    expect(run.stderr.trimEnd().split("\n")).toHaveLength(1)
    expect(seen(fixture)).toEqual([PROFILE_LINE, `POST ${OWN_HOST}${START_PATH}`])
    expect(leaksAny(run)).toBe(false)
  })

  test("a code Substack refuses with the same request is a failure of its own, never a second try", async () => {
    const fixture = await confirmFixture({ complete: [REAUTHENTICATION_REPLY, TAKEN] })

    const run = await confirmOn(fixture, [], { isTTY: true, readStdin: typing(CODE, CODE).readStdin })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toContain("Substack asks the person to confirm that it is them")
    expect(sentTo(fixture, COMPLETE_PATH)).toHaveLength(1)
  })
})
