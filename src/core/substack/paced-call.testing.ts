import { readFile } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"
import type { ToolRuntime } from "../runtime"
import type { ToolContext } from "../tool"
import type { SubstackClient } from "./client"
import {
  FAKE_COOKIE_HEADER,
  fakeClock,
  fakeCookies,
  fakeLookup,
  jsonReply,
  type FakeClock,
  type FakeLookup,
} from "./client.testing"
import { cookieVariable, cookiesFrom, type Cookies } from "./cookies"
import { ensureLabelDir, type LabelPaths } from "./labels"
import type { Outbox } from "./outbox"
import { pacedCall, type PacedCallOptions } from "./paced-call"
import { paceSettings, type PaceSettings } from "./pacing"
import { removeTempDirs, tempStateDir } from "./pacing.testing"
import { EMPTY_PACING_STATE, readPacingState, writePacingState, type PacingState } from "./pacing-state"
import type { Connect } from "./transport"
import { fakeServer, type FakeReply, type FakeRequest, type FakeServer } from "./transport.testing"

/** Fixtures the paced-call and call tests share: a label on a temp state directory, a fake server, a fake clock and a sleep that moves it. */

/** A path the fake server answers as a read. */
export const READ_URL = "https://substack.com/api/v1/ping"

/** A path a write goes to. */
export const WRITE_URL = "https://substack.com/api/v1/things"

/** What the fake server answers by default. */
export const ANSWER = { answer: 42 }

/** The fingerprint of the cookies `fakeCookies` makes. */
export const FINGERPRINT = fakeCookies().fingerprint

/** Another session's cookies, made up. */
export const OTHER_COOKIES: Cookies = cookiesFrom("substack.sid=othersid0123456789wxyz", "variable")

/** Another session's fingerprint. */
export const OTHER_FINGERPRINT = OTHER_COOKIES.fingerprint

/** How long a fake sleep really waits, so a lock held by another call is tried again at once. */
const REAL_WAIT_MS = 5

/** The prefix of the variables and the command line a test context names. */
export const ENV_PREFIX = "TEST"
export const CLI = "test-cli"

/** What a test gives a call to replace its waiting and its connections: the fixture's own sleep and server. */
type Overrides = Required<Pick<PacedCallOptions<unknown>, "sleep" | "connect" | "lookup">>

/** A label `default` on a temp state directory, with a fake server and clock. */
export type PacedFixture = {
  stateDir: string
  paths: LabelPaths
  server: FakeServer
  clock: FakeClock
  lookup: FakeLookup
  /** Every wait the code asked for, in milliseconds. */
  sleeps: number[]
  /** The sleep and connection a call needs to run against the fixture. */
  overrides: Overrides
  /** Changes what the fake server answers from now on. */
  respond(handler: (request: FakeRequest) => FakeReply | Promise<FakeReply>): void
  /** `pacedCall` with the fixture's label, cookies, settings, clock, sleep and server; `extra` overrides any option. */
  run<T>(run: (client: SubstackClient, outbox: Outbox) => Promise<T>, extra?: Partial<PacedCallOptions<T>>): Promise<T>
  /** A read call: a GET of `READ_URL`. */
  read(extra?: Partial<PacedCallOptions<unknown>>): Promise<unknown>
  /** A write call: a POST to `WRITE_URL`. */
  write(extra?: Partial<PacedCallOptions<unknown>>): Promise<unknown>
  /** The pacing state as stored. */
  state(): Promise<PacingState>
  /** Stores a state, as an earlier call would have left it. */
  seed(state: Partial<PacingState>): Promise<void>
  /** The text of the pacing file. */
  pacingText(): Promise<string>
}

/** How long `until` waits between looks, and the most looks it takes before it gives up. */
const POLL_MS = 2
const MAX_POLLS = 1_000

/** Waits, in real time, until `condition` holds; throws when it never does. */
export async function until(condition: () => boolean): Promise<void> {
  for (let polls = 0; !condition(); polls++) {
    if (polls >= MAX_POLLS) throw new Error("the condition never held")
    await delay(POLL_MS)
  }
}

const servers: FakeServer[] = []

/** Stops the servers and removes the directories the fixtures made; call it after each test. */
export async function cleanUpPaced(): Promise<void> {
  await Promise.all(servers.splice(0).map((server) => server.close()))
  await removeTempDirs()
}

/** A tool call's context on the fixture's state directory and clock; `env` sets the variables, and the other parts replace the context's own fields. */
export function contextFor(
  fixture: PacedFixture,
  parts: Partial<ToolContext> & { env?: ToolRuntime["env"] } = {},
): ToolContext {
  const { env = { [cookieVariable(ENV_PREFIX, "default")]: FAKE_COOKIE_HEADER }, ...rest } = parts
  return {
    cwd: fixture.stateDir,
    stateDir: fixture.stateDir,
    runtime: { envPrefix: ENV_PREFIX, cli: CLI, env, now: fixture.clock.now },
    ...rest,
  }
}

/** A fixture for the label `default`: the fake server answers `ANSWER` unless a test says otherwise. */
export async function pacedFixture(settings: PaceSettings = paceSettings()): Promise<PacedFixture> {
  const stateDir = await tempStateDir()
  const paths = await ensureLabelDir(stateDir, "default")
  let handler: (request: FakeRequest) => FakeReply | Promise<FakeReply> = () => jsonReply(ANSWER)
  const server = await fakeServer((request) => handler(request))
  servers.push(server)
  const clock = fakeClock()
  const lookup = fakeLookup()
  const sleeps: number[] = []
  const overrides: Overrides = {
    sleep: async (ms) => {
      sleeps.push(ms)
      await delay(Math.min(ms, REAL_WAIT_MS))
      clock.advance(ms)
    },
    connect: server.connect as Connect,
    lookup,
  }

  const run: PacedFixture["run"] = (call, extra = {}) =>
    pacedCall({
      paths,
      cookies: fakeCookies(),
      kind: "read",
      settings,
      run: call,
      now: clock.now,
      ...overrides,
      ...extra,
    })

  return {
    stateDir,
    paths,
    server,
    clock,
    lookup,
    sleeps,
    overrides,
    respond: (next) => {
      handler = next
    },
    run,
    read: (extra) => run((client) => client.get(READ_URL), extra),
    write: (extra) => run((client) => client.send("POST", WRITE_URL, { a: 1 }), { kind: "write", ...extra }),
    state: () => readPacingState(paths),
    seed: (state) => writePacingState(paths, { ...EMPTY_PACING_STATE, ...state }),
    pacingText: () => readFile(paths.pacing, "utf8"),
  }
}
