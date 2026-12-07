import { FAKE_COOKIE_HEADER, FAKE_COOKIE_TEXTS, isProfileRequest, jsonReply } from "../core/substack/client.testing"
import { OTHER_COOKIES, type PacedFixture } from "../core/substack/paced-call.testing"
import { STATE_DIR_FLAG } from "./command-args"
import { runCommand, type CommandRun } from "./commands.testing"
import { runLoginCommand, type LoginIo } from "./login"

/** Fixtures the tests of `login` share: the command over a paced fixture's state directory, clock, sleep and fake server. */

/** The cookies a person pastes: the fake session, as a browser holds it. */
export const COOKIES = FAKE_COOKIE_HEADER

/** Another session's cookies, as a person pastes them. */
export const OTHER_TEXT = OTHER_COOKIES.header

/** What the fake answers a request for the profile with. */
export const PROFILE = { id: 7, name: "Ada Lovelace", handle: "ada" }

/** Standard input that must never be read. */
export const MUST_NOT_READ = async (): Promise<string> => {
  throw new Error("must not read standard input")
}

/** Makes the fake server answer the profile request with `profile`, and any other request with an empty object. */
export function answerProfile(fixture: PacedFixture, profile: unknown = PROFILE): void {
  fixture.respond((request) => (isProfileRequest(request) ? jsonReply(profile) : jsonReply({})))
}

/** Runs `login` on the fixture's state directory; `argv` and `overrides` are given after, so they win over the fixture's own. */
export function loginOn(
  fixture: PacedFixture,
  argv: string[] = [],
  overrides: Partial<LoginIo> = {},
): Promise<CommandRun> {
  return runCommand(runLoginCommand, [`${STATE_DIR_FLAG}=${fixture.stateDir}`, ...argv], {
    now: fixture.clock.now,
    ...fixture.overrides,
    ...overrides,
  })
}

/** Whether anything of the made-up cookies, or of `extra`, shows in what the command said. */
export function leaks(run: CommandRun, extra: readonly string[] = []): boolean {
  return [...FAKE_COOKIE_TEXTS, ...OTHER_COOKIES.secrets, ...extra].some((value) =>
    (run.stdout + run.stderr).includes(value),
  )
}
