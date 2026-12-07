import { afterEach, describe, expect, test } from "bun:test"
import { isAbortError } from "../errors"
import { createSubstackClient, MAX_REPLY_BYTES, REQUEST_TIMEOUT_MS } from "./client"
import { CLOCK_START, closeFakeClients, fakeClient, fakeCookies, toolError } from "./client.testing"
import { rejected, refusingConnect, type FakeReply } from "./transport.testing"

afterEach(closeFakeClients)

const URL_UNDER_TEST = "https://substack.com/api/v1/a"

/** A call limit short enough for a test to wait out. */
const SHORT_LIMIT_MS = 60

/** The delays of every timer set while `run` runs, in order. */
async function timerDelays(run: () => Promise<unknown>): Promise<number[]> {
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

describe("the call's time limit", () => {
  test("a deadline that has passed sends nothing and does not count as contacted", async () => {
    const fake = await fakeClient(undefined, { limitMs: 1000 })
    fake.clock.advance(1000)
    const error = await toolError(fake.client.get(URL_UNDER_TEST))
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "timeout" } })
    expect(error.message).toContain("substack.com/api/v1/a")
    expect(fake.server.requests).toHaveLength(0)
    expect(fake.client.report()).toEqual({ contacted: false })
  })

  test("a write and the profile check obey it too", async () => {
    const fake = await fakeClient(undefined, { limitMs: 0 })
    expect((await toolError(fake.client.send("POST", URL_UNDER_TEST, {}))).details).toEqual({ reason: "timeout" })
    expect((await toolError(fake.client.profile())).details).toEqual({ reason: "timeout" })
    expect(fake.server.requests).toHaveLength(0)
  })

  test("a request gets 30 s, or what is left of the call's time when that is less", async () => {
    const generous = await fakeClient()
    expect(await timerDelays(() => generous.client.get(URL_UNDER_TEST))).toContain(REQUEST_TIMEOUT_MS)

    const tight = await fakeClient(undefined, { limitMs: 10_000 })
    tight.clock.advance(2_500)
    const delays = await timerDelays(() => tight.client.get(URL_UNDER_TEST))
    expect(delays).toContain(7_500)
    expect(delays).not.toContain(REQUEST_TIMEOUT_MS)
  })

  test("a hung server is given up on when the call's time is up, once", async () => {
    const fake = await fakeClient(() => ({ hang: true }), { limitMs: SHORT_LIMIT_MS })
    const started = Date.now()
    const error = await toolError(fake.client.get(URL_UNDER_TEST))
    expect(Date.now() - started).toBeLessThan(REQUEST_TIMEOUT_MS / 10)
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "timeout" } })
    expect(fake.server.requests).toHaveLength(1)
    expect(fake.client.report()).toEqual({ contacted: true })
  })

  test("time that runs out between two hops stops the chain before the second request", async () => {
    const fake = await fakeClient(
      () => {
        fake.clock.advance(1000)
        return { status: 302, headers: { location: "/b" } }
      },
      { limitMs: 1000 },
    )
    const error = await toolError(fake.client.get(URL_UNDER_TEST))
    expect(error.details).toEqual({ reason: "timeout" })
    expect(fake.server.requests).toHaveLength(1)
    expect(fake.client.report().contacted).toBe(true)
  })
})

describe("what a failed transport is reported as", () => {
  test("a refused connection is unreachable, and the server was not contacted", async () => {
    const fake = await fakeClient(undefined, { base: await refusingConnect() })
    const error = await toolError(fake.client.get(URL_UNDER_TEST))
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "unreachable" } })
    expect(fake.client.report()).toEqual({ contacted: false })
  })

  const BROKEN: readonly (readonly [string, FakeReply])[] = [
    ["a connection closed without a reply", { destroy: true }],
    ["a reply cut short", { truncate: true, body: "x".repeat(100) }],
    ["a body that is not gzip", { headers: { "content-encoding": "gzip" }, body: "not gzip at all" }],
    ["an encoding nobody asked for", { headers: { "content-encoding": "br" }, body: "{}" }],
  ]

  for (const [name, reply] of BROKEN) {
    test(`${name} is broken, and was contacted`, async () => {
      const fake = await fakeClient(() => reply)
      const error = await toolError(fake.client.get(URL_UNDER_TEST))
      expect(error).toMatchObject({ code: "upstream_error", details: { reason: "broken" } })
      expect(fake.client.report().contacted).toBe(true)
    })
  }

  test("a reply over 8 MiB is too_large", async () => {
    const fake = await fakeClient(() => ({ body: Buffer.alloc(MAX_REPLY_BYTES + 1, 0x20) }))
    const error = await toolError(fake.client.get(URL_UNDER_TEST))
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "too_large" } })
    expect(fake.client.report().contacted).toBe(true)
  })

  test("a connect that throws is an internal_error, and nothing was contacted", async () => {
    const fake = await fakeClient(undefined, {
      base: () => {
        throw new Error("boom")
      },
    })
    expect(await toolError(fake.client.get(URL_UNDER_TEST))).toMatchObject({ code: "internal_error" })
    expect(fake.client.report()).toEqual({ contacted: false })
  })

  test("a failure is not retried", async () => {
    const fake = await fakeClient(() => ({ status: 500 }))
    await toolError(fake.client.get(URL_UNDER_TEST))
    expect(fake.server.requests).toHaveLength(1)
  })
})

describe("cancellation", () => {
  test("a signal that is already aborted sends nothing and rejects with an AbortError", async () => {
    const controller = new AbortController()
    controller.abort()
    const fake = await fakeClient(undefined, { signal: controller.signal, limitMs: 0 })
    const error = await rejected(fake.client.get(URL_UNDER_TEST))
    expect(isAbortError(error)).toBe(true)
    expect(fake.server.requests).toHaveLength(0)
  })

  test("an abort while a request hangs rejects with an AbortError, not a ToolError", async () => {
    const controller = new AbortController()
    const fake = await fakeClient(() => ({ hang: true }), { signal: controller.signal })
    setTimeout(() => controller.abort(), SHORT_LIMIT_MS / 2)
    const error = await rejected(fake.client.send("POST", URL_UNDER_TEST, {}))
    expect(isAbortError(error)).toBe(true)
    expect((error as Error).name).toBe("AbortError")
    expect(fake.client.report().contacted).toBe(true)
  })
})

describe("a name lookup", () => {
  const hung = (): Promise<never> => new Promise(() => {})

  test("that does not answer is given up on when the call's time is up, with nothing sent", async () => {
    const client = createSubstackClient({
      cookies: fakeCookies(),
      now: () => CLOCK_START,
      deadline: CLOCK_START + SHORT_LIMIT_MS,
      lookup: hung,
    })
    const error = await toolError(client.get("https://news.example.com/api/v1/a"))
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "timeout" } })
    expect(error.message).toContain("news.example.com")
    expect(client.report()).toEqual({ contacted: false })
  })

  test("is abandoned when the call is cancelled", async () => {
    const controller = new AbortController()
    const client = createSubstackClient({
      cookies: fakeCookies(),
      now: () => CLOCK_START,
      deadline: CLOCK_START + REQUEST_TIMEOUT_MS,
      lookup: hung,
      signal: controller.signal,
    })
    setTimeout(() => controller.abort(), SHORT_LIMIT_MS / 2)
    expect(isAbortError(await rejected(client.get("https://news.example.com/api/v1/a")))).toBe(true)
    expect(client.report()).toEqual({ contacted: false })
  })

  test("is not started once the call's time is up", async () => {
    const fake = await fakeClient(undefined, { limitMs: 0 })
    const error = await toolError(fake.client.get("https://news.example.com/api/v1/a"))
    expect(error.details).toEqual({ reason: "timeout" })
    expect(fake.lookup.calls).toHaveLength(0)
  })
})
