import type { LookupFunction } from "node:net"
import { ToolError } from "../errors"
import { abortError } from "../exec"
import type { Cookies } from "./cookies"
import {
  failure,
  judgeReply,
  NO_SIGNED_IN_USER,
  refusedSession,
  uncertain,
  upstreamOrUncertain,
  where,
} from "./client-reply"
import { isSubstackHost, pinnedLookup, resolvePublicHost, type Lookup, type Resolution } from "./hosts"
import { maskError, maskText, maskValue } from "./mask"
import {
  send as transportSend,
  TransportError,
  type Connect,
  type TransportFailure,
  type TransportResponse,
} from "./transport"

/** The time limit a later layer gives a call that only reads. */
export const READ_CALL_TIMEOUT_MS = 60_000

/** The most one request may take, as long as the call's own limit leaves that much. */
export const REQUEST_TIMEOUT_MS = 30_000

/** The most a form request may take, as long as the call's own limit leaves that much: it may carry an upload. */
export const FORM_REQUEST_TIMEOUT_MS = 120_000

/** The most bytes of decoded body a reply may have. */
export const MAX_REPLY_BYTES = 8 * 1024 * 1024

/** The most redirects a read follows: it sends at most one request more than this. */
export const MAX_REDIRECTS = 3

/** The endpoint that says who the session signs in as. */
export const PROFILE_URL = "https://substack.com/api/v1/user/profile/self"

/** The browser the requests say they come from. */
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

const JSON_CONTENT_TYPE = "application/json"

const FORM_CONTENT_TYPE = "application/x-www-form-urlencoded"

/** The statuses that send a read elsewhere, when they carry a `location`. */
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308])

/** The `details.reason` of each transport failure; `refused` has none, since it means the client broke its own rules. */
const TRANSPORT_REASONS: Readonly<Partial<Record<TransportFailure, string>>> = {
  timeout: "timeout",
  unreachable: "unreachable",
  too_large: "too_large",
  undecodable: "broken",
  broken: "broken",
}

type Refusal = "scheme" | "credentials" | "port" | "not_substack" | Extract<Resolution, { ok: false }>["reason"]

/** How a refusal reads after the address it is about. */
const REFUSAL_TEXT: Readonly<Record<Refusal, string>> = {
  scheme: "is not an https address",
  credentials: "carries a user name or password",
  port: "names a port; only the default one is used",
  not_substack: "is not a Substack address; writes go only to Substack",
  address: "is an address, not a name",
  no_dot: "is a name without a dot",
  local_suffix: "is a local name",
  private_address: "resolves to an address that is not public",
  unresolved: "could not be resolved",
}

/** Everything a client needs to be made for one call. */
export type SubstackClientOptions = {
  cookies: Cookies
  /** The clock, epoch ms. */
  now: () => number
  /** The time (by `now`) after which nothing more is sent: the call's limit. */
  deadline: number
  signal?: AbortSignal
  /** Replaced in tests. */
  connect?: Connect
  lookup?: Lookup
}

/** What Substack made of the session during this call; absent when no answer told. */
export type SessionVerdict = { active: true } | { active: false; error: string }

/** What the call did, for whoever records it. Safe to store: nothing of a cookie. */
export type ClientReport = {
  /** Whether any request reached, or may have reached, a server. */
  contacted: boolean
  /** Whether a request that changes something reached, or may have reached, a server. */
  wrote: boolean
  session?: SessionVerdict
  /** Epoch ms until which Substack asked not to be called. */
  rateLimitedUntil?: number
}

/** The signed-in user as the profile endpoint gives it: at least an id; the rest as Substack sent it. */
export type Profile = { id: number | string } & Record<string, unknown>

/** The one way to Substack: see `createSubstackClient`. */
export type SubstackClient = {
  /** A read: GET, following redirects; the reply's JSON. */
  get(url: string | URL): Promise<unknown>
  /** Anything but a read: sent once to Substack with the cookies, never redirected; the reply's JSON (or `null` for an empty 2xx body). */
  send(method: string, url: string | URL, json?: unknown): Promise<unknown>
  /** A form sent to Substack: POST, `application/x-www-form-urlencoded`, once, never redirected; the reply's JSON (or `null` for an empty 2xx body). */
  sendForm(url: string | URL, fields: Readonly<Record<string, string>>): Promise<unknown>
  /** The signed-in user, or `unauthenticated` when Substack does not recognise the session. */
  profile(): Promise<Profile>
  report(): ClientReport
}

/** `read` follows redirects, `write` is sent to Substack alone, `profile` is the session check. */
type Mode = "read" | "write" | "profile"

/** What a request carries: the text and the content type it is sent with. */
type Payload = { text: string; contentType: string }

type Pending = {
  mode: Mode
  method: string
  url: URL
  payload?: Payload
  /** The most the request may take; `REQUEST_TIMEOUT_MS` when absent. */
  timeoutMs?: number
}

/** What a request is sent with: the headers its session calls for, and the addresses a custom host is pinned to. */
type Prepared = { headers: Record<string, string>; lookup?: LookupFunction }

function urlProblem(url: URL): Refusal | undefined {
  if (url.protocol !== "https:") return "scheme"
  if (url.username !== "" || url.password !== "") return "credentials"
  if (url.port !== "") return "port"
  return undefined
}

function withoutFragment(url: URL): URL {
  const copy = new URL(url)
  copy.hash = ""
  return copy
}

function parseUrl(url: string | URL): URL {
  try {
    return new URL(url)
  } catch {
    throw failure("invalid_argument", "url", "The URL is not valid.")
  }
}

/** The failure of the URL a call names: a bad argument, or a name that does not exist. */
function refusedStart(reason: Refusal, url: URL): ToolError {
  const message = `${where(url)} ${REFUSAL_TEXT[reason]}.`
  return reason === "unresolved" ? failure("not_found", reason, message) : failure("invalid_argument", reason, message)
}

function refusedRedirect(reason: Refusal, from: URL, to: URL): ToolError {
  const message = `${where(from)} redirected to ${to.host}, which ${REFUSAL_TEXT[reason]}.`
  return failure("upstream_error", "redirect_refused", message)
}

/** The target of a redirect, or `redirect_refused` when `location` is no address. */
function redirectTarget(location: string, from: URL): URL {
  try {
    return withoutFragment(new URL(location, from))
  } catch {
    throw failure("upstream_error", "redirect_refused", `${where(from)} redirected to an address that is not valid.`)
  }
}

/** The failure the transport gives while the TLS handshake had not ended, before anything of the request left. */
const NOTHING_SENT_FAILURE: TransportFailure = "unreachable"

/** Whether the request of a failed exchange may have arrived: the connection was made and the failure is not `NOTHING_SENT_FAILURE`. */
function mayHaveArrived(error: TransportError): boolean {
  return error.contacted && error.kind !== NOTHING_SENT_FAILURE
}

/** The failure of a request that did not complete; a write that may have arrived may have been carried out. */
function fromTransport(error: TransportError, write: boolean): ToolError {
  const reason = TRANSPORT_REASONS[error.kind]
  if (reason === undefined) return new ToolError("internal_error", error.message)
  return write && mayHaveArrived(error)
    ? uncertain(reason, `${error.message}.`)
    : failure("upstream_error", reason, error.message)
}

function isProfile(value: unknown): value is Profile {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const { id } = value as { id?: unknown }
  return (typeof id === "string" || typeof id === "number") && Boolean(id)
}

/**
 * The client for one tool call: every request goes through it, and it
 * remembers nothing beyond the call; `report()` tells what to record.
 *
 * A request to `substack.com` or a subdomain carries the cookies; any other
 * host, reached only by a read, gets none and is connected to the public
 * addresses it was checked against. A read follows up to `MAX_REDIRECTS`
 * redirects, each hop judged afresh; nothing else is redirected, and nothing
 * is retried. Substack's answers become `ToolError`s as `judgeReply` says; a
 * 401 or 403 is checked once against the profile before it is called a
 * refused session; one whose body asks for the person to be confirmed is reported as that,
 * unchecked. A request that changes something (`send`, `sendForm`) may
 * have arrived without an answer to show for it: a redirect, a status outside
 * 2xx that Substack did not refuse, a body that is not JSON, or a failure
 * after the connection was made. That is `uncertain`, and the report's
 * `wrote` says such a request was made. Every result and error is masked of the cookies.
 */
export function createSubstackClient(options: SubstackClientOptions): SubstackClient {
  const { cookies, now, deadline, signal, connect, lookup } = options
  const state: ClientReport = { contacted: false, wrote: false }
  let profileCheck: Promise<Profile> | undefined

  async function prepare(url: URL, signedInOnly: boolean): Promise<Prepared | { refusal: Refusal }> {
    const problem = urlProblem(url)
    if (problem !== undefined) return { refusal: problem }
    const headers = { accept: JSON_CONTENT_TYPE, "user-agent": USER_AGENT }
    if (isSubstackHost(url.hostname)) return { headers: { ...headers, cookie: cookies.header } }
    if (signedInOnly) return { refusal: "not_substack" }
    const resolution = await lookedUpInTime(url)
    if (!resolution.ok) return { refusal: resolution.reason }
    return { headers, lookup: pinnedLookup(resolution.addresses) }
  }

  /** What is left of the call, in ms; throws when the call was cancelled or its time ran out. */
  function timeLeft(url: URL): number {
    if (signal?.aborted) throw abortError(signal)
    const left = deadline - now()
    if (left <= 0) {
      throw failure("upstream_error", "timeout", `The time limit of the call ran out before ${where(url)} was sent.`)
    }
    return left
  }

  /** Looks a host up within the call's limits: a resolver takes none of its own, so one that hangs would outlive the call. */
  async function lookedUpInTime(url: URL): Promise<Resolution> {
    const left = timeLeft(url)
    let timer: ReturnType<typeof setTimeout> | undefined
    let onAbort: (() => void) | undefined
    try {
      return await Promise.race([
        resolvePublicHost(url.hostname, lookup),
        new Promise<never>((_resolve, reject) => {
          const late = failure("upstream_error", "timeout", `${url.host} was not looked up in time.`)
          timer = setTimeout(() => reject(late), Math.min(REQUEST_TIMEOUT_MS, left))
          onAbort = () => reject(abortError(signal!))
          signal?.addEventListener("abort", onAbort, { once: true })
        }),
      ])
    } finally {
      clearTimeout(timer)
      if (onAbort) signal?.removeEventListener("abort", onAbort)
    }
  }

  /** Notes that a request reached, or may have reached, a server; a write's is noted as a write too, when it may have `arrived`. */
  function noteContact(pending: Pending, arrived = true): void {
    state.contacted = true
    if (pending.mode === "write" && arrived) state.wrote = true
  }

  async function dispatch(pending: Pending, url: URL, prepared: Prepared): Promise<TransportResponse> {
    const left = timeLeft(url)
    const { payload } = pending
    try {
      const response = await transportSend(
        {
          method: pending.method,
          url,
          headers:
            payload === undefined ? prepared.headers : { ...prepared.headers, "content-type": payload.contentType },
          timeoutMs: Math.min(pending.timeoutMs ?? REQUEST_TIMEOUT_MS, left),
          maxBytes: MAX_REPLY_BYTES,
          ...(payload !== undefined && { body: payload.text }),
          ...(prepared.lookup && { lookup: prepared.lookup }),
          ...(signal && { signal }),
        },
        connect,
      )
      noteContact(pending)
      return response
    } catch (error) {
      if (!(error instanceof TransportError)) {
        // A request cancelled on its way does not say how far it got, so it counts as one that may have arrived.
        noteContact(pending)
        throw error
      }
      if (error.contacted) noteContact(pending, mayHaveArrived(error))
      throw fromTransport(error, pending.mode === "write")
    }
  }

  /** Sends the request and follows the redirects a read may; gives the last reply and the URL it answered. */
  async function perform(pending: Pending): Promise<{ response: TransportResponse; url: URL }> {
    let url = withoutFragment(pending.url)
    let previous: URL | undefined
    for (let hop = 0; ; hop++) {
      const prepared = await prepare(url, pending.mode === "write")
      if ("refusal" in prepared) {
        throw previous ? refusedRedirect(prepared.refusal, previous, url) : refusedStart(prepared.refusal, url)
      }
      const response = await dispatch(pending, url, prepared)
      const location = response.headers.location
      if (!REDIRECT_STATUSES.has(response.status) || !location) return { response, url }
      if (pending.mode !== "read") {
        throw upstreamOrUncertain(
          pending.mode === "write",
          "redirect",
          `${where(url)} answered with a redirect, which is not followed.`,
        )
      }
      if (hop === MAX_REDIRECTS) {
        throw failure("upstream_error", "too_many_redirects", `${where(url)} was redirected too many times.`)
      }
      previous = url
      url = redirectTarget(location, url)
    }
  }

  async function run(pending: Pending): Promise<unknown> {
    const { response, url } = await perform(pending)
    const judgement = judgeReply(response, url, now(), pending.mode === "write")
    if (judgement.kind === "ok") return judgement.value
    if (judgement.kind === "failed") {
      if (judgement.rateLimitedUntil !== undefined) state.rateLimitedUntil = judgement.rateLimitedUntil
      throw judgement.error
    }
    if (pending.mode === "profile") {
      state.session = { active: false, error: `${judgement.status} from the profile endpoint` }
      throw refusedSession()
    }
    await (profileCheck ??= fetchProfile())
    throw judgement.forbidden
  }

  async function fetchProfile(): Promise<Profile> {
    const value = await run({ mode: "profile", method: "GET", url: new URL(PROFILE_URL) })
    if (isProfile(value)) {
      state.session = { active: true }
      return value
    }
    state.session = { active: false, error: NO_SIGNED_IN_USER }
    throw refusedSession()
  }

  async function masked<T>(task: () => Promise<T>): Promise<T> {
    try {
      return maskValue(await task(), cookies.secrets)
    } catch (error) {
      throw maskError(error, cookies.secrets)
    }
  }

  return {
    get: (url) => masked(() => run({ mode: "read", method: "GET", url: parseUrl(url) })),
    send: (method, url, json) =>
      masked(() => {
        const text = json === undefined ? undefined : JSON.stringify(json)
        const payload = text === undefined ? undefined : { text, contentType: JSON_CONTENT_TYPE }
        return run({ mode: "write", method, url: parseUrl(url), ...(payload && { payload }) })
      }),
    sendForm: (url, fields) =>
      masked(() =>
        run({
          mode: "write",
          method: "POST",
          url: parseUrl(url),
          payload: { text: new URLSearchParams(fields).toString(), contentType: FORM_CONTENT_TYPE },
          timeoutMs: FORM_REQUEST_TIMEOUT_MS,
        }),
      ),
    profile: () => masked(fetchProfile),
    report: () => ({
      contacted: state.contacted,
      wrote: state.wrote,
      ...(state.session && {
        session: state.session.active
          ? state.session
          : { active: false, error: maskText(state.session.error, cookies.secrets) },
      }),
      ...(state.rateLimitedUntil !== undefined && { rateLimitedUntil: state.rateLimitedUntil }),
    }),
  }
}
