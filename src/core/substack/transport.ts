import type { ClientRequest, IncomingMessage } from "node:http"
import { request as httpsRequest } from "node:https"
import type { LookupFunction, Socket } from "node:net"
import type { TLSSocket } from "node:tls"
import { createGunzip, type Gunzip } from "node:zlib"
import { abortError } from "../exec"

/** What opens the connection: `node:https.request` in production, replaced in tests. */
export type Connect = typeof httpsRequest

/** One request: what to send, and the limits it must stay within. */
export type TransportRequest = {
  method: string
  /** Must be `https:`; anything else is a programming error and fails as `refused` before connecting. */
  url: URL
  headers: Readonly<Record<string, string>>
  /** Sent with its `Content-Length`; absent for a read. */
  body?: string | Uint8Array
  /** The time this request may take from the call to the end of the body, in milliseconds. */
  timeoutMs: number
  /** The most bytes of decoded body to accept. */
  maxBytes: number
  /** When given, the connection is made to the addresses it returns and the name is never looked up again. */
  lookup?: LookupFunction
  signal?: AbortSignal
}

/** What the server answered. */
export type TransportResponse = {
  status: number
  /** Names lowercased; a repeated header keeps node's own joining, and `set-cookie` is not exposed at all. */
  headers: Readonly<Record<string, string>>
  /** The decoded body. */
  body: Buffer
}

/** Why a request failed; see `TransportError`. */
export type TransportFailure = "refused" | "unreachable" | "timeout" | "too_large" | "undecodable" | "broken"

/** The words each failure adds to the request's host and path in the message. */
const FAILURE_TEXT: Readonly<Record<TransportFailure, string>> = {
  refused: "was not sent: only https requests are made",
  unreachable: "could not be reached",
  timeout: "did not answer in time",
  too_large: "answered with more than the allowed size",
  undecodable: "answered with a body that could not be decoded",
  broken: "lost its connection before the answer was complete",
}

/** The only encoding the transport asks for and decodes besides none. */
const GZIP = "gzip"

/** Headers the transport sets itself, whatever the caller passed (lowercase). */
const OWNED_HEADERS: ReadonlySet<string> = new Set(["accept-encoding", "content-length"])

/** The statuses whose reply has no body: no content, and not modified. */
const BODILESS_STATUSES: ReadonlySet<number> = new Set([204, 304])

/** The header that is never exposed: the transport keeps no cookie. */
const SET_COOKIE = "set-cookie"

/** The longest delay `setTimeout` takes; a longer one would fire at once. */
const MAX_TIMER_MS = 2 ** 31 - 1

/** A request that failed in one of a few named ways. It carries no cause, since a cause could hold headers. */
export class TransportError extends Error {
  readonly kind: TransportFailure
  /** Whether the request reached, or may have reached, the server: true from the moment the socket connected. */
  readonly contacted: boolean

  constructor(kind: TransportFailure, message: string, contacted: boolean) {
    super(message)
    this.name = "TransportError"
    this.kind = kind
    this.contacted = contacted
  }
}

/** The request's headers without the ones the transport sets, plus those it sets. */
function requestHeaders(request: TransportRequest): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(request.headers)) {
    if (!OWNED_HEADERS.has(name.toLowerCase())) headers[name] = value
  }
  headers["accept-encoding"] = GZIP
  if (request.body !== undefined) headers["content-length"] = String(Buffer.byteLength(request.body))
  return headers
}

/** The reply's headers as a plain object: lowercase names, string values, no `set-cookie`. */
function responseHeaders(response: IncomingMessage): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(response.headers)) {
    if (value === undefined || name === SET_COOKIE) continue
    headers[name] = Array.isArray(value) ? value.join(", ") : value
  }
  return headers
}

/**
 * Sends one HTTPS request and returns the reply, or fails with a
 * `TransportError` (or rejects with an `AbortError` when `request.signal`
 * aborts). It follows no redirect and keeps no connection and no cookie: every
 * request opens its own connection, over `request.lookup` when given, with TLS
 * checked against the URL's host name.
 *
 * It asks for `gzip` and decodes it as a stream. The cap counts decoded bytes
 * as they arrive, so a body that inflates past it is cut off. One timer covers
 * the time from the call to the end of the body. The promise settles once, the
 * timer and the abort listener are cleared, and the socket is destroyed on
 * every failure. Messages name the host and the path, never the query, a
 * header or the body.
 *
 * @param connect Opens the connection; defaults to `node:https.request`.
 */
export function send(request: TransportRequest, connect: Connect = httpsRequest): Promise<TransportResponse> {
  const { url, signal, maxBytes } = request
  return new Promise<TransportResponse>((resolve, reject) => {
    const failure = (kind: TransportFailure, contacted: boolean): TransportError =>
      new TransportError(kind, `${url.host}${url.pathname} ${FAILURE_TEXT[kind]}`, contacted)

    if (url.protocol !== "https:") return reject(failure("refused", false))
    if (signal?.aborted) return reject(abortError(signal))
    if (!(request.timeoutMs > 0)) return reject(failure("timeout", false))

    let req: ClientRequest | undefined
    let decoder: Gunzip | undefined
    let settled = false
    let contacted = false
    let handshaking = false
    let responded = false

    const finish = (settle: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener("abort", onAbort)
      decoder?.destroy()
      req?.destroy()
      settle()
    }
    const fail = (kind: TransportFailure): void => finish(() => reject(failure(kind, contacted)))
    /** Before the TCP connection, or before the TLS handshake ended, the server was not reached. */
    const failConnection = (): void => fail(responded || (contacted && !handshaking) ? "broken" : "unreachable")
    const onAbort = (): void => finish(() => reject(abortError(signal!)))
    const timer = setTimeout(() => fail("timeout"), Math.min(request.timeoutMs, MAX_TIMER_MS))
    signal?.addEventListener("abort", onAbort, { once: true })

    const readBody = (response: IncomingMessage): void => {
      const encoding = String(response.headers["content-encoding"] ?? "")
        .trim()
        .toLowerCase()
      if (encoding !== "" && encoding !== "identity" && encoding !== GZIP) return fail("undecodable")
      const declared = Number(response.headers["content-length"])
      // A reply that carries no body may still name an encoding, and nothing is there to decode.
      const bodiless =
        request.method.toUpperCase() === "HEAD" || BODILESS_STATUSES.has(response.statusCode ?? 0) || declared === 0
      if (encoding !== GZIP && !bodiless && declared > maxBytes) return fail("too_large")

      const chunks: Buffer[] = []
      let size = 0
      decoder = encoding === GZIP && !bodiless ? createGunzip() : undefined
      decoder?.on("error", () => fail("undecodable"))
      response.on("error", failConnection)
      response.on("close", () => {
        if (!response.complete) failConnection()
      })
      const body = decoder ? response.pipe(decoder) : response
      body.on("data", (chunk: Buffer) => {
        if (settled) return
        size += chunk.length
        if (size > maxBytes) return fail("too_large")
        chunks.push(chunk)
      })
      body.on("end", () =>
        finish(() =>
          resolve({
            status: response.statusCode ?? 0,
            headers: responseHeaders(response),
            body: Buffer.concat(chunks),
          }),
        ),
      )
    }

    try {
      req = connect(
        {
          protocol: "https:",
          hostname: url.hostname.replace(/^\[(.*)\]$/, "$1"),
          port: url.port === "" ? undefined : Number(url.port),
          path: `${url.pathname}${url.search}`,
          method: request.method,
          headers: requestHeaders(request),
          agent: false,
          ...(request.lookup && { lookup: request.lookup }),
        },
        (response) => {
          responded = true
          if (!settled) readBody(response)
        },
      )
    } catch {
      return fail("refused")
    }
    req.on("socket", (socket: Socket) => {
      socket.once("connect", () => {
        contacted = true
      })
      if ((socket as TLSSocket).encrypted === true) {
        handshaking = true
        socket.once("secureConnect", () => {
          handshaking = false
        })
      }
    })
    req.on("error", failConnection)
    req.on("close", () => {
      if (!responded) failConnection()
    })
    req.end(request.body)
  })
}
