import { afterEach, describe, expect, test } from "bun:test"
import { isAbortError } from "../errors"
import { send, TransportError } from "./transport"
import { rejected, replyServer, testRequest, trackTimers } from "./transport.testing"

const CAP = 1000
const SHORT_MS = 50
const TRACKED_TIMEOUT_MS = 123_456

const { serve, close } = replyServer()

afterEach(close)

describe("send size cap", () => {
  test("a body exactly at the cap is accepted", async () => {
    const fake = await serve({ body: "a".repeat(CAP) })
    const response = await send(testRequest({ maxBytes: CAP }), fake.connect)
    expect(response.body).toHaveLength(CAP)
  })

  test("an identity body over the cap is too_large", async () => {
    const fake = await serve({ body: "a".repeat(CAP + 1) })
    const error = await rejected(send(testRequest({ maxBytes: CAP }), fake.connect))
    expect(error).toMatchObject({ name: "TransportError", kind: "too_large", contacted: true })
  })

  test("a content-length over the cap fails without reading the body", async () => {
    const fake = await serve({ headers: { "Content-Length": String(CAP * 100) }, body: "a" })
    const error = await rejected(send(testRequest({ maxBytes: CAP }), fake.connect))
    expect(error).toMatchObject({ kind: "too_large" })
  })

  test("a body sent in pieces is cut off at the cap", async () => {
    const fake = await serve({ body: "a".repeat(CAP * 10), trickle: { chunk: 100, everyMs: 10 } })
    const started = Date.now()
    const error = await rejected(send(testRequest({ maxBytes: CAP }), fake.connect))
    expect(error).toMatchObject({ kind: "too_large" })
    // The whole body would take a second to arrive.
    expect(Date.now() - started).toBeLessThan(500)
  })

  test("a gzip body that inflates past the cap is too_large", async () => {
    const fake = await serve({ body: Buffer.alloc(50 * 1024 * 1024), gzip: true })
    const error = await rejected(send(testRequest({ maxBytes: CAP }), fake.connect))
    expect(error).toMatchObject({ kind: "too_large", contacted: true })
  })

  test("a gzip body that inflates to exactly the cap is accepted", async () => {
    const fake = await serve({ body: "b".repeat(CAP), gzip: true })
    expect((await send(testRequest({ maxBytes: CAP }), fake.connect)).body).toHaveLength(CAP)
  })
})

describe("send time limit", () => {
  test("a server that never answers is a timeout, contacted", async () => {
    const fake = await serve({ hang: true })
    const error = await rejected(send(testRequest({ timeoutMs: SHORT_MS }), fake.connect))
    expect(error).toBeInstanceOf(TransportError)
    expect(error).toMatchObject({ kind: "timeout", contacted: true })
  })

  test("a body that outlives the timer is a timeout", async () => {
    const fake = await serve({ body: "a".repeat(200), trickle: { chunk: 1, everyMs: 10 } })
    const error = await rejected(send(testRequest({ timeoutMs: SHORT_MS * 2 }), fake.connect))
    expect(error).toMatchObject({ kind: "timeout", contacted: true })
  })

  test("a time limit of zero is a timeout without connecting", async () => {
    const fake = await serve({})
    const error = await rejected(send(testRequest({ timeoutMs: 0 }), fake.connect))
    expect(error).toMatchObject({ kind: "timeout", contacted: false })
    expect(fake.connects).toHaveLength(0)
  })

  test("a negative time limit is a timeout without connecting", async () => {
    const fake = await serve({})
    expect(await rejected(send(testRequest({ timeoutMs: -1 }), fake.connect))).toMatchObject({ kind: "timeout" })
    expect(fake.connects).toHaveLength(0)
  })

  test("a reply in time clears the timer", async () => {
    const timers = trackTimers(TRACKED_TIMEOUT_MS)
    try {
      const fake = await serve({ body: "ok" })
      await send(testRequest({ timeoutMs: TRACKED_TIMEOUT_MS }), fake.connect)
      expect(timers.pending()).toBe(0)
    } finally {
      timers.restore()
    }
  })
})

describe("send abort", () => {
  test("an aborted signal rejects with an AbortError without connecting", async () => {
    const fake = await serve({})
    const controller = new AbortController()
    controller.abort()
    const error = await rejected(send(testRequest({ signal: controller.signal }), fake.connect))
    expect(isAbortError(error)).toBe(true)
    expect(error).not.toBeInstanceOf(TransportError)
    expect(fake.connects).toHaveLength(0)
  })

  test("an abort during the request rejects with an AbortError and clears the timer", async () => {
    const timers = trackTimers(TRACKED_TIMEOUT_MS)
    try {
      const fake = await serve({ hang: true })
      const controller = new AbortController()
      const pending = rejected(
        send(testRequest({ signal: controller.signal, timeoutMs: TRACKED_TIMEOUT_MS }), fake.connect),
      )
      while (fake.requests.length === 0) await new Promise((resolve) => setTimeout(resolve, 5))
      expect(timers.pending()).toBe(1)
      controller.abort()
      const error = await pending
      expect(isAbortError(error)).toBe(true)
      expect(error).not.toBeInstanceOf(TransportError)
      expect(timers.pending()).toBe(0)
    } finally {
      timers.restore()
    }
  })

  test("the reason of the signal is used when it is an AbortError", async () => {
    const fake = await serve({ hang: true })
    const controller = new AbortController()
    const reason = new DOMException("stop", "AbortError")
    const pending = rejected(send(testRequest({ signal: controller.signal }), fake.connect))
    controller.abort(reason)
    expect(await pending).toBe(reason)
  })
})
