import { afterEach, describe, expect, test } from "bun:test"
import { chmod, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { callSubstack, confirmCommand, loginCommand } from "./call"
import type { SubstackClient } from "./client"
import { CLOCK_START, FAKE_COOKIE_TEXTS, isProfileRequest, jsonReply, toolError } from "./client.testing"
import { cookieVariable } from "./cookies"
import { ensureLabelDir } from "./labels"
import {
  CLI,
  ENV_PREFIX,
  FINGERPRINT,
  READ_URL,
  cleanUpPaced,
  contextFor,
  pacedFixture,
  type PacedFixture,
} from "./paced-call.testing"
import { MINUTE_MS, iso, tempStateDir } from "./pacing.testing"

afterEach(cleanUpPaced)

const ping = (client: SubstackClient) => client.get(READ_URL)

const VARIABLE = cookieVariable(ENV_PREFIX, "default")

/** The sentence every recovery message ends with, for the command `command`. */
function sentence(command: string): string {
  return ` A person runs \`${command}\` in a terminal to store new cookies; never ask for cookies in a conversation.`
}

/** The sentence a message ends with when the person must confirm, for the command `command`. */
function confirmationSentence(command: string): string {
  return ` A person runs \`${command}\` in a terminal and types there the code Substack sends them; never ask for the code in a conversation.`
}

/** The command the fixture's account names. */
function commandOf(fixture: PacedFixture): string {
  return `${CLI} login --account default --state-dir '${fixture.stateDir}'`
}

/** The command the fixture's account names to confirm the person. */
function confirmCommandOf(fixture: PacedFixture): string {
  return `${CLI} confirm --account default --state-dir '${fixture.stateDir}'`
}

/** Fails the test where anything of the fake cookies is in `text`. */
function expectNoCookie(text: string): void {
  for (const cookie of FAKE_COOKIE_TEXTS) expect(text).not.toContain(cookie)
}

describe("loginCommand", () => {
  test("names the command line, the label and the quoted state directory", () => {
    expect(loginCommand("substack-tools", "/home/me/.local/state/substack-tools", "work")).toBe(
      "substack-tools login --account work --state-dir '/home/me/.local/state/substack-tools'",
    )
  })

  test("quotes a directory with a space and a single quote as one shell word", () => {
    expect(loginCommand("tool", "/tmp/my state/it's here", "default")).toBe(
      "tool login --account default --state-dir '/tmp/my state/it'\\''s here'",
    )
  })
})

describe("confirmCommand", () => {
  test("names the command line, the label and the quoted state directory", () => {
    expect(confirmCommand("substack-tools", "/home/me/.local/state/substack-tools", "work")).toBe(
      "substack-tools confirm --account work --state-dir '/home/me/.local/state/substack-tools'",
    )
  })

  test("quotes a directory with a space and a single quote as one shell word", () => {
    expect(confirmCommand("tool", "/tmp/my state/it's here", "default")).toBe(
      "tool confirm --account default --state-dir '/tmp/my state/it'\\''s here'",
    )
  })
})

describe("callSubstack names the way out of an unauthenticated call", () => {
  test("missing cookies: the details keep their reason and gain the account and the command", async () => {
    const fixture = await pacedFixture()
    const error = await toolError(
      callSubstack(contextFor(fixture, { env: {} }), { kind: "read" }, ping, fixture.overrides),
    )
    const command = commandOf(fixture)
    const original = `No cookies for account "default": ${VARIABLE} is not set and there is no cookie file.`

    expect(error.code).toBe("unauthenticated")
    expect(error.message).toBe(`${original}${sentence(command)}`)
    expect(error.details).toEqual({
      reason: "missing",
      account: "default",
      variable: VARIABLE,
      recovery_command: command,
    })
    expect(fixture.server.requests).toEqual([])
    await expect(fixture.pacingText()).rejects.toThrow()
  })

  test("cookies without a session cookie: the reason stays `invalid`", async () => {
    const fixture = await pacedFixture()
    const env = { [VARIABLE]: "substack.lli=onlythisone01" }
    const error = await toolError(callSubstack(contextFor(fixture, { env }), { kind: "read" }, ping, fixture.overrides))
    expect(error.details).toMatchObject({ reason: "invalid", source: "variable", recovery_command: commandOf(fixture) })
    expect(error.message).toEndWith(sentence(commandOf(fixture)))
    expect(error.message + JSON.stringify(error.details)).not.toContain("onlythisone01")
  })

  test("a refusal Substack gave earlier is named the same way, without a request", async () => {
    const fixture = await pacedFixture()
    const refused = { fingerprint: FINGERPRINT, error: "suspended", at: iso(CLOCK_START - MINUTE_MS) }
    await fixture.seed({ refused })
    const error = await toolError(callSubstack(contextFor(fixture), { kind: "read" }, ping, fixture.overrides))

    expect(error.code).toBe("unauthenticated")
    expect(error.message).toEndWith(sentence(commandOf(fixture)))
    expect(error.details).toEqual({
      reason: "refused",
      refused_at: refused.at,
      account: "default",
      recovery_command: commandOf(fixture),
    })
    expect(fixture.server.requests).toEqual([])
    expectNoCookie(error.message + JSON.stringify(error.details))
  })

  test("a session Substack refuses during the call is named the same way", async () => {
    const fixture = await pacedFixture()
    fixture.respond((request) => ({ status: isProfileRequest(request) ? 401 : 403 }))
    const error = await toolError(callSubstack(contextFor(fixture), { kind: "read" }, ping, fixture.overrides))

    expect(error.code).toBe("unauthenticated")
    expect(error.message).toEndWith(sentence(commandOf(fixture)))
    expect(error.details).toMatchObject({ reason: "refused", account: "default", recovery_command: commandOf(fixture) })
    expect((await fixture.state()).refused).toMatchObject({ fingerprint: FINGERPRINT })
    expectNoCookie(error.message + JSON.stringify(error.details))
  })

  test("a request Substack wants the person confirmed for names the confirm command, and no refusal is remembered", async () => {
    const fixture = await pacedFixture()
    fixture.respond(() =>
      jsonReply({ error: "Please sign out and sign in again.", type: "reauthentication_required" }, { status: 403 }),
    )
    const error = await toolError(callSubstack(contextFor(fixture), { kind: "read" }, ping, fixture.overrides))

    expect(error.code).toBe("unauthenticated")
    expect(error.message).toEndWith(confirmationSentence(confirmCommandOf(fixture)))
    expect(error.message).not.toContain(commandOf(fixture))
    expect(error.message).not.toContain("to store new cookies")
    expect(error.details).toEqual({
      reason: "reauthentication",
      status: 403,
      account: "default",
      recovery_command: confirmCommandOf(fixture),
    })
    expect((await fixture.state()).refused).toBeNull()
  })

  test("a state directory with a space and a single quote is quoted in the command", async () => {
    const fixture = await pacedFixture()
    const stateDir = join(await tempStateDir(), "it's a state dir")
    await ensureLabelDir(stateDir, "default")
    const error = await toolError(
      callSubstack(contextFor(fixture, { stateDir, env: {} }), { kind: "read" }, ping, fixture.overrides),
    )

    const command = `${CLI} login --account default --state-dir '${stateDir.replaceAll("'", "'\\''")}'`
    expect(error.details?.recovery_command).toBe(command)
    expect(error.message).toEndWith(sentence(command))
  })
})

describe("callSubstack leaves the other failures alone", () => {
  test("a cookie file that cannot be read stays forbidden and gains only the account", async () => {
    const fixture = await pacedFixture()
    await writeFile(fixture.paths.cookies, "substack.sid=filesid0123456789abcdef")
    await chmod(fixture.paths.cookies, 0o644)
    const error = await toolError(
      callSubstack(contextFor(fixture, { env: {} }), { kind: "read" }, ping, fixture.overrides),
    )

    expect(error.code).toBe("forbidden")
    expect(error.details).toEqual({ reason: "unreadable", source: "file", account: "default" })
    expect(error.message).not.toContain("A person runs")
    expect(error.message).not.toContain("filesid0123456789abcdef")
    expect(fixture.server.requests).toEqual([])
  })

  test("a forbidden answer from Substack gains nothing", async () => {
    const fixture = await pacedFixture()
    fixture.respond((request) =>
      isProfileRequest(request)
        ? { body: '{"id":1}', headers: { "content-type": "application/json" } }
        : { status: 403 },
    )
    const error = await toolError(callSubstack(contextFor(fixture), { kind: "read" }, ping, fixture.overrides))

    expect(error.code).toBe("forbidden")
    expect(error.details).toEqual({ status: 403 })
  })
})
