import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http"
import type { RequestOptions } from "node:https"
import type { AddressInfo, LookupFunction } from "node:net"
import { setTimeout as delay } from "node:timers/promises"
import { gzipSync } from "node:zlib"
import type { Connect, TransportRequest } from "./transport"

/** Fixtures the transport and client tests share: a fake server on 127.0.0.1 and the `connect` that reaches it. */

/** The address the fake server listens on. */
export const LOOPBACK_ADDRESS = "127.0.0.1"

/** The time limit `testRequest` gives a request: long enough that only a test that means it hits it. */
const TEST_TIMEOUT_MS = 5_000

/** The size cap `testRequest` gives a request. */
const TEST_MAX_BYTES = 1024 * 1024

/** How long a truncated reply waits after its first half, so the half is flushed before the socket closes. */
const TRUNCATE_DELAY_MS = 20

/** Marks which `connect` call a request came from; the fake removes it before it records the request. */
const CONNECT_INDEX_HEADER = "x-fake-connect-index"

/** A request the fake saw. */
export type FakeRequest = {
  method: string
  /** The path and the query. */
  url: string
  /** The `Host` header. */
  host: string
  headers: Record<string, string>
  body: string
  /** The `lookup` option the transport passed to `connect`. */
  lookup?: unknown
}

/** What the fake answers a request with. */
export type FakeReply = {
  /** Defaults to 200. */
  status?: number
  headers?: Record<string, string>
  body?: string | Buffer
  /** Compresses the body and sets `content-encoding`. */
  gzip?: boolean
  /** Never answers. */
  hang?: boolean
  /** Closes the socket without a reply. */
  destroy?: boolean
  /** Sends the body in pieces of `chunk` bytes, one every `everyMs`. */
  trickle?: { chunk: number; everyMs: number }
  /** Sends the headers and the first half of the body, then closes the socket. */
  truncate?: boolean
}

/** A running fake server. */
export type FakeServer = {
  /** Stands in for `https.request`: sends the request over plain HTTP to the fake, `Host` and the rest kept. */
  connect: Connect
  /** Every request, in order. */
  requests: FakeRequest[]
  /** The options each `connect` call was given, in order. */
  connects: RequestOptions[]
  /** Stops the server and cuts every connection; calling it again does nothing. */
  close(): Promise<void>
}

/** A GET of `https://substack.com/api/v1/x?q=1` with generous limits; a test overrides what it examines. */
export function testRequest(overrides: Partial<TransportRequest> = {}): TransportRequest {
  return {
    method: "GET",
    url: new URL("https://substack.com/api/v1/x?q=1"),
    headers: {},
    timeoutMs: TEST_TIMEOUT_MS,
    maxBytes: TEST_MAX_BYTES,
    ...overrides,
  }
}

/** A `lookup` that answers every name with `address`, in the single and the `all` shape node asks for. */
export function lookupTo(address = LOOPBACK_ADDRESS): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all)
      (callback as (error: null, addresses: { address: string; family: number }[]) => void)(null, [
        { address, family: 4 },
      ])
    else callback(null, address, 4)
  }
}

/** A `lookup` that fails the way a name that does not resolve does. */
export function failingLookup(): LookupFunction {
  return (hostname, _options, callback) => {
    const error = Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: "ENOTFOUND" })
    callback(error, "", 4)
  }
}

/** The error `promise` rejects with; undefined when it resolves, so the test's own assertion fails. */
export function rejected(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  )
}

/** Counts the timers set with exactly `delayMs` that have neither fired nor been cleared. */
export function trackTimers(delayMs: number): { pending(): number; restore(): void } {
  const original = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout }
  const open = new Set<unknown>()
  globalThis.setTimeout = ((handler: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    if (ms !== delayMs) return original.setTimeout(handler, ms, ...args)
    const handle = original.setTimeout(
      (...inner: unknown[]) => {
        open.delete(handle)
        handler(...inner)
      },
      ms,
      ...args,
    )
    open.add(handle)
    return handle
  }) as typeof setTimeout
  globalThis.clearTimeout = ((handle: Parameters<typeof clearTimeout>[0]) => {
    open.delete(handle)
    original.clearTimeout(handle)
  }) as typeof clearTimeout
  return {
    pending: () => open.size,
    restore: () => {
      globalThis.setTimeout = original.setTimeout
      globalThis.clearTimeout = original.clearTimeout
    },
  }
}

/** A `connect` that sends every request to `port` here over plain HTTP, recording the options it was given. */
function connectTo(port: number, connects: RequestOptions[] = []): Connect {
  const connect = (options: RequestOptions, callback?: (response: IncomingMessage) => void) => {
    const index = connects.push(options)
    const hostname = String(options.hostname)
    return httpRequest(
      {
        // With a `lookup` the name goes through it, so a test can fail or redirect it; otherwise nothing is looked up.
        host: options.lookup ? hostname : LOOPBACK_ADDRESS,
        port,
        method: options.method,
        path: options.path,
        agent: false,
        lookup: options.lookup,
        headers: { host: hostname, ...options.headers, [CONNECT_INDEX_HEADER]: String(index - 1) },
      },
      callback,
    )
  }
  return connect as Connect
}

/** A `connect` aimed at a port nothing listens on, so every request is refused. */
export async function refusingConnect(): Promise<Connect> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, LOOPBACK_ADDRESS, resolve))
  const { port } = server.address() as AddressInfo
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return connectTo(port)
}

async function readBody(incoming: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of incoming) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString("utf8")
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  return Object.keys(headers).some((key) => key.toLowerCase() === name)
}

async function writeReply(incoming: IncomingMessage, response: ServerResponse, reply: FakeReply): Promise<void> {
  if (reply.hang) return
  if (reply.destroy) return void incoming.socket.destroy()
  let body = typeof reply.body === "string" ? Buffer.from(reply.body) : (reply.body ?? Buffer.alloc(0))
  const headers = { ...reply.headers }
  if (reply.gzip) {
    body = gzipSync(body)
    headers["content-encoding"] = "gzip"
  }
  const { trickle, truncate } = reply
  if (!trickle && !hasHeader(headers, "content-length")) headers["content-length"] = String(body.length)
  response.writeHead(reply.status ?? 200, headers)
  if (truncate) {
    response.write(body.subarray(0, Math.floor(body.length / 2)))
    setTimeout(() => incoming.socket.destroy(), TRUNCATE_DELAY_MS)
  } else if (trickle) {
    for (let offset = 0; offset < body.length && !response.destroyed; offset += trickle.chunk) {
      response.write(body.subarray(offset, offset + trickle.chunk))
      await delay(trickle.everyMs)
    }
    if (!response.destroyed) response.end()
  } else {
    response.end(body)
  }
}

/** Starts a fake server on 127.0.0.1 that answers every request with what `handler` returns. */
export async function fakeServer(
  handler: (request: FakeRequest) => FakeReply | Promise<FakeReply>,
): Promise<FakeServer> {
  const requests: FakeRequest[] = []
  const connects: RequestOptions[] = []

  const server = createServer((incoming, response) => {
    void (async () => {
      const headers: Record<string, string> = {}
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (value !== undefined && name !== CONNECT_INDEX_HEADER)
          headers[name] = Array.isArray(value) ? value.join(", ") : value
      }
      const request: FakeRequest = {
        method: incoming.method ?? "GET",
        url: incoming.url ?? "",
        host: headers.host ?? "",
        headers,
        body: await readBody(incoming),
        lookup: connects[Number(incoming.headers[CONNECT_INDEX_HEADER])]?.lookup,
      }
      requests.push(request)
      await writeReply(incoming, response, await handler(request))
    })().catch(() => incoming.socket.destroy())
  })
  await new Promise<void>((resolve) => server.listen(0, LOOPBACK_ADDRESS, resolve))
  const { port } = server.address() as AddressInfo

  let closed: Promise<void> | undefined
  return {
    connect: connectTo(port, connects),
    requests,
    connects,
    close: () => {
      closed ??= new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
      return closed
    },
  }
}

/**
 * A `serve(reply)` that starts a fake server answering every request with
 * `reply`, and a `close()` for `afterEach` that stops the last one it started.
 */
export function replyServer(): { serve(reply?: FakeReply): Promise<FakeServer>; close(): Promise<void> } {
  let server: FakeServer | undefined
  return {
    async serve(reply = {}) {
      server = await fakeServer(() => reply)
      return server
    },
    async close() {
      await server?.close()
      server = undefined
    },
  }
}
