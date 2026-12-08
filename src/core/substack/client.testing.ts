import type { ClientRequest, IncomingMessage } from "node:http"
import type { RequestOptions } from "node:https"
import type { LookupFunction } from "node:net"
import { ToolError } from "../errors"
import { createSubstackClient, PROFILE_URL, READ_CALL_TIMEOUT_MS, type SubstackClient } from "./client"
import { cookiesFrom, type Cookies } from "./cookies"
import type { Lookup, ResolvedAddress } from "./hosts"
import type { Connect } from "./transport"
import { fakeServer, rejected, type FakeReply, type FakeRequest, type FakeServer } from "./transport.testing"

/** Fixtures the client tests share: made-up cookies, a fake name server and clock, and a client over a fake server. */

/** A made-up session cookie, lowercase so that it also reads the same inside a host name. */
export const FAKE_SID = "fakesid0123456789abcd"

/** A made-up cookie as the browser stores it, percent-encoded. */
export const FAKE_LLI_RAW = "fake%2Flli%2Bvalue%2001"

/** The same cookie, decoded. */
export const FAKE_LLI_DECODED = "fake/lli+value 01"

/** Every spelling of a fake cookie that must never leave the client. */
export const FAKE_COOKIE_TEXTS: readonly string[] = [FAKE_SID, FAKE_LLI_RAW, FAKE_LLI_DECODED]

/** The `Cookie` header the fake cookies make. */
export const FAKE_COOKIE_HEADER = `substack.sid=${FAKE_SID}; substack.lli=${FAKE_LLI_RAW}`

/** A public address every name resolves to, unless a test says otherwise. */
export const PUBLIC_ADDRESS = "93.184.216.34"

/** The call's start by the fake clock, epoch ms. */
export const CLOCK_START = Date.parse("2026-12-07T00:00:00Z")

/** The path of the profile request. */
export const PROFILE_PATH = new URL(PROFILE_URL).pathname

/** A `Lookup` that records the names it was asked for. */
export type FakeLookup = Lookup & { calls: string[] }

/** A clock a test sets. */
export type FakeClock = { now: () => number; set(ms: number): void; advance(ms: number): void }

/** What `fakeClient` makes. */
export type FakeClient = {
  client: SubstackClient
  server: FakeServer
  clock: FakeClock
  lookup: FakeLookup
  /** The `lookup` option each `connect` call was given, in order; `undefined` where none was. */
  pinned: (LookupFunction | undefined)[]
}

export type FakeClientOptions = {
  /** Where the requests go after the pinned lookup is taken off; defaults to the fake server's. */
  base?: Connect
  /** Name → addresses or `"unresolved"`; any other name resolves to `PUBLIC_ADDRESS`. */
  names?: Record<string, readonly string[] | "unresolved">
  /** How long the call may take by the clock, in milliseconds. */
  limitMs?: number
  signal?: AbortSignal
}

/** The form of `Connect` that takes options, the one the transport calls. */
type OptionsConnect = (options: RequestOptions, callback?: (response: IncomingMessage) => void) => ClientRequest

const open: FakeServer[] = []

/** The fake cookies, as a label's variable would give them. */
export function fakeCookies(): Cookies {
  return cookiesFrom(FAKE_COOKIE_HEADER, "variable")
}

/** A reply of JSON, with whatever else `extra` sets. */
export function jsonReply(value: unknown, extra: FakeReply = {}): FakeReply {
  return { ...extra, headers: { "content-type": "application/json", ...extra.headers }, body: JSON.stringify(value) }
}

/** Whether the fake saw the profile request. */
export function isProfileRequest(request: FakeRequest): boolean {
  return request.url === PROFILE_PATH
}

/** A clock that stands where it is set, from `CLOCK_START`. */
export function fakeClock(): FakeClock {
  let time = CLOCK_START
  return {
    now: () => time,
    set: (ms) => {
      time = ms
    },
    advance: (ms) => {
      time += ms
    },
  }
}

/** A name server that answers from `names`, and records what it was asked. */
export function fakeLookup(names: FakeClientOptions["names"] = {}): FakeLookup {
  const calls: string[] = []
  const lookup: Lookup = async (host) => {
    calls.push(host)
    const answer = names[host] ?? [PUBLIC_ADDRESS]
    if (answer === "unresolved") throw new Error(`getaddrinfo ENOTFOUND ${host}`)
    return answer.map((address): ResolvedAddress => ({ address, family: address.includes(":") ? 6 : 4 }))
  }
  return Object.assign(lookup, { calls })
}

/** What the message of an `uncertain` write says besides what happened. */
export const MAY_HAVE_BEEN_CARRIED_OUT = "may have been carried out"

/** The delays of every timer set while `run` runs, in order. */
export async function timerDelays(run: () => Promise<unknown>): Promise<number[]> {
  const original = globalThis.setTimeout
  const delays: number[] = []
  globalThis.setTimeout = ((handler: () => void, ms?: number, ...args: unknown[]) => {
    delays.push(ms ?? 0)
    return original(handler, ms, ...args)
  }) as typeof setTimeout
  try {
    await run()
  } finally {
    globalThis.setTimeout = original
  }
  return delays
}

/** The `ToolError` `promise` rejects with; fails the test where it resolves or rejects with anything else. */
export async function toolError(promise: Promise<unknown>): Promise<ToolError> {
  const error = await rejected(promise)
  if (!(error instanceof ToolError)) throw new Error(`Expected a ToolError, got ${String(error)}`)
  return error
}

/** The addresses a pinned `lookup` answers with. */
export function pinnedAddresses(lookup: LookupFunction): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const done = (error: unknown, addresses: unknown): void => {
      if (error) return reject(error)
      resolve((addresses as ResolvedAddress[]).map(({ address }) => address))
    }
    lookup("any.example", { all: true }, done as Parameters<LookupFunction>[2])
  })
}

/**
 * A client over a fake server on 127.0.0.1. Its `connect` records the `lookup`
 * option and removes it before the fake sees the request: the fake would dial
 * the host name through it, which would leave the machine. Call
 * `closeFakeClients` after each test.
 */
export async function fakeClient(
  handler: (request: FakeRequest) => FakeReply | Promise<FakeReply> = () => jsonReply({}),
  options: FakeClientOptions = {},
): Promise<FakeClient> {
  const server = await fakeServer(handler)
  open.push(server)
  const pinned: (LookupFunction | undefined)[] = []
  const base = (options.base ?? server.connect) as OptionsConnect
  const connect = ((request: RequestOptions, callback?: (response: IncomingMessage) => void) => {
    const { lookup, ...rest } = request
    pinned.push(lookup as LookupFunction | undefined)
    return base(rest, callback)
  }) as Connect
  const clock = fakeClock()
  const lookup = fakeLookup(options.names)
  const client = createSubstackClient({
    cookies: fakeCookies(),
    now: clock.now,
    deadline: CLOCK_START + (options.limitMs ?? READ_CALL_TIMEOUT_MS),
    connect,
    lookup,
    ...(options.signal && { signal: options.signal }),
  })
  return { client, server, clock, lookup, pinned }
}

/** Stops every server `fakeClient` started. */
export async function closeFakeClients(): Promise<void> {
  await Promise.all(open.splice(0).map((server) => server.close()))
}
