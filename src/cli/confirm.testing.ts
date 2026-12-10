import { PROFILE_PATH, isProfileRequest, jsonReply } from "../core/substack/client.testing"
import { ownProfile } from "../core/substack/own-publication.testing"
import { pacedFixture, type PacedFixture } from "../core/substack/paced-call.testing"
import type { FakeReply } from "../core/substack/transport.testing"
import { STATE_DIR_FLAG } from "./command-args"
import { runCommand, signedInAccount, type CommandRun } from "./commands.testing"
import { runConfirmCommand, type ConfirmIo } from "./confirm"

/** Fixtures the tests of `confirm` share: the command over a paced fixture's state directory, clock, sleep and fake server. */

/** The code a person types, made up. */
export const CODE = "123456"

/** The host of the publication `ownProfile` is admin of. */
export const OWN_HOST = "ann.substack.com"

/** The path of the request that starts a confirmation. */
export const START_PATH = "/api/v1/reauthenticate/start"

/** The path of the request that sends the code. */
export const COMPLETE_PATH = "/api/v1/reauthenticate/complete"

/** What Substack answers the start with when it emails a code, and when it wants an authenticator's. */
export const EMAIL_START = jsonReply({ method: "email" })
export const TOTP_START = jsonReply({ method: "totp" })

/** What Substack answers a code it takes with. */
export const TAKEN = jsonReply({})

/** What Substack was seen to answer a wrong code with. */
export const WRONG_CODE_REPLY = jsonReply({ error: "Der Code ist falsch.", type: "single" }, { status: 400 })

/** What Substack answers with when it wants the person confirmed for the very request. */
export const REAUTHENTICATION_REPLY = jsonReply(
  { error: "Please sign out and sign in again.", type: "reauthentication_required" },
  { status: 403 },
)

/** What the fake Substack answers: the profile, the start, and the codes in turn (the last one again once the rest are used). */
export type Answers = { profile?: unknown; start?: FakeReply; complete?: readonly FakeReply[] }

/** Makes the fake server answer as `answers` say, and any other request with 404. */
export function answerConfirmation(fixture: PacedFixture, answers: Answers = {}): void {
  const { profile = ownProfile(), start = EMAIL_START, complete = [TAKEN] } = answers
  let sent = 0
  fixture.respond((request) => {
    if (isProfileRequest(request)) return jsonReply(profile)
    if (request.url === START_PATH) return start
    if (request.url === COMPLETE_PATH) return complete[Math.min(sent++, complete.length - 1)]!
    return { status: 404 }
  })
}

/** A fixture whose account `default` has its cookie file, answered as `answers` say. */
export async function confirmFixture(answers: Answers = {}): Promise<PacedFixture> {
  const fixture = await pacedFixture()
  await signedInAccount(fixture.stateDir, "default")
  answerConfirmation(fixture, answers)
  return fixture
}

/** Runs `confirm` on the fixture's state directory; `argv` and `overrides` are given after, so they win over the fixture's own. */
export function confirmOn(
  fixture: PacedFixture,
  argv: string[] = [],
  overrides: Partial<ConfirmIo> = {},
): Promise<CommandRun> {
  return runCommand(runConfirmCommand, [`${STATE_DIR_FLAG}=${fixture.stateDir}`, ...argv], {
    now: fixture.clock.now,
    ...fixture.overrides,
    ...overrides,
  })
}

/** Standard input that gives each of `inputs` to one read, then nothing, as a terminal gives each typed line and a pipe its end. */
export function typing(...inputs: string[]): { readStdin(): Promise<string>; reads(): number } {
  let reads = 0
  return { readStdin: async () => inputs[reads++] ?? "", reads: () => reads }
}

/** Every request the fake saw, as `METHOD host/path`. */
export function seen(fixture: PacedFixture): string[] {
  return fixture.server.requests.map(({ method, host, url }) => `${method} ${host}${url}`)
}

/** The requests to `path` the fake saw. */
export function sentTo(fixture: PacedFixture, path: string) {
  return fixture.server.requests.filter((request) => request.url === path)
}

/** The path of the profile request, as `seen` shows it. */
export const PROFILE_LINE = `GET substack.com${PROFILE_PATH}`
