import { ToolError, type ErrorCode, type ErrorDetails } from "../errors"
import { isSubstackHost } from "./hosts"
import type { TransportResponse } from "./transport"

/** What a write's `uncertain` says besides what happened: the request may have done its work. */
const MAY_HAVE_BEEN_CARRIED_OUT = "The request may have been carried out."

/** What `Retry-After` is raised to when it asks for less, in seconds. */
const RATE_LIMIT_MIN_SECONDS = 60

/** What `Retry-After` is cut to when it asks for more, in seconds: one day. */
const RATE_LIMIT_MAX_SECONDS = 86_400

/** How long a rate limit lasts when `Retry-After` is missing or is not a number of seconds, in seconds. */
const RATE_LIMIT_DEFAULT_SECONDS = 900

const MS_PER_SECOND = 1000

/** A `Retry-After` that is a whole number of seconds; an HTTP date is not one. */
const WHOLE_SECONDS = /^\d+$/

const TOO_MANY_REQUESTS = 429

const NOT_FOUND = 404

/** The first and last 4xx status: Substack refusing the request, so a write answered so changed nothing. */
const CLIENT_ERROR_MIN = 400
const CLIENT_ERROR_MAX = 499

/** The statuses that say the session was not accepted, or that the account may not see the thing. */
const REFUSED_STATUSES: ReadonlySet<number> = new Set([401, 403])

/** The `type` of a refusal's body that asks for the person to be confirmed. */
const REAUTHENTICATION_TYPE = "reauthentication_required"

/** The `details.reason` of a request Substack wants the person confirmed for. */
export const REAUTHENTICATION_REASON = "reauthentication"

/** The most bytes of a refusal's body that are looked at for its `type`. */
const REFUSAL_BODY_MAX_BYTES = 4096

/** A refusal's `type` that is kept: a word, never text Substack wrote for a person. */
const REFUSAL_TYPE = /^[a-z][a-z0-9_]{0,63}$/

/** A reply of this content type may be a bot-protection page. */
const HTML_CONTENT_TYPE = "text/html"

/** The words a bot-protection page opens with. */
const CHALLENGE_MARKER = "Just a moment"

/** How much of a page is searched for `CHALLENGE_MARKER`, in characters. */
const CHALLENGE_SCAN_CHARS = 4000

/** What the profile request says when it is refused; it is never a cookie's text. */
export const NO_SIGNED_IN_USER = "no signed-in user"

/** The kind of answer a reply came to, see `judgeReply`. */
export type Judgement =
  | { kind: "ok"; value: unknown }
  | { kind: "failed"; error: ToolError; rateLimitedUntil?: number }
  /** A 401 or 403: whether it means a refused session or a thing out of reach is for the profile to tell. */
  | { kind: "refused"; status: number; forbidden: ToolError }

/** What a request is called in a message: its host and path, never the query. */
export function where(url: URL): string {
  return `${url.host}${url.pathname}`
}

/** An error whose `details.reason` tells a caller which failure it is, plus any fields in `extra`. */
export function failure(code: ErrorCode, reason: string, message: string, extra: ErrorDetails = {}): ToolError {
  return new ToolError(code, message, { details: { reason, ...extra } })
}

/**
 * A write that may have been carried out: `uncertain`, with `details.reason`
 * and any fields in `extra`. The message is `what` happened (it names the
 * request's host and path) and that the request may have been carried out.
 */
export function uncertain(reason: string, what: string, extra: ErrorDetails = {}): ToolError {
  return failure("uncertain", reason, `${what} ${MAY_HAVE_BEEN_CARRIED_OUT}`, extra)
}

/** `uncertain` when the request `mayHaveBeenCarriedOut`, otherwise `upstream_error`; the same reason and message either way. */
export function upstreamOrUncertain(
  mayHaveBeenCarriedOut: boolean,
  reason: string,
  message: string,
  extra: ErrorDetails = {},
): ToolError {
  return mayHaveBeenCarriedOut ? uncertain(reason, message, extra) : failure("upstream_error", reason, message, extra)
}

/** The session was not accepted: `unauthenticated`, `details.reason` `refused`. */
export function refusedSession(): ToolError {
  return failure("unauthenticated", "refused", "Substack did not accept the session cookies; sign in again.")
}

/** Substack asks the person to confirm that it is them before this request: `unauthenticated`, `details.reason` `reauthentication`. */
export function reauthenticationRequired(at: string, status: number): ToolError {
  const message =
    `${at} was refused: Substack asks the person to confirm that it is them, with a code it emails or an ` +
    "authenticator app shows, before it does this. Signing in again does not do it, and other calls still work with the session."
  return failure("unauthenticated", REAUTHENTICATION_REASON, message, { status })
}

/**
 * The `type` of a refusal from Substack: the word a JSON object body gives
 * as its `type`, when the reply comes from a Substack host and its body is no
 * longer than `REFUSAL_BODY_MAX_BYTES`. Nothing else of the body is read.
 */
function refusalType(response: TransportResponse, url: URL): string | undefined {
  if (!isSubstackHost(url.hostname) || response.body.length > REFUSAL_BODY_MAX_BYTES) return undefined
  try {
    const parsed: unknown = JSON.parse(response.body.toString("utf8"))
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined
    const type = (parsed as { type?: unknown }).type
    return typeof type === "string" && REFUSAL_TYPE.test(type) ? type : undefined
  } catch {
    return undefined
  }
}

/** `details` with the refusal's `type` as `substack_type`, when it has one. */
function withType(details: ErrorDetails, type: string | undefined): ErrorDetails {
  return type === undefined ? details : { ...details, substack_type: type }
}

function retryAfterSeconds(header: string | undefined): number {
  const text = header?.trim()
  if (text === undefined || !WHOLE_SECONDS.test(text)) return RATE_LIMIT_DEFAULT_SECONDS
  return Math.min(RATE_LIMIT_MAX_SECONDS, Math.max(RATE_LIMIT_MIN_SECONDS, Number(text)))
}

function isChallenge(response: TransportResponse): boolean {
  if ((response.headers["cf-mitigated"] ?? "").trim() !== "") return true
  const contentType = (response.headers["content-type"] ?? "").toLowerCase()
  return (
    contentType.includes(HTML_CONTENT_TYPE) &&
    response.body.toString("utf8").slice(0, CHALLENGE_SCAN_CHARS).includes(CHALLENGE_MARKER)
  )
}

function failed(error: ToolError, rateLimitedUntil?: number): Judgement {
  return { kind: "failed", error, ...(rateLimitedUntil !== undefined && { rateLimitedUntil }) }
}

/**
 * What a reply to the request at `url` means, by the first rule that
 * matches: a rate limit (`rateLimitedUntil` counts from `now`, epoch ms), a
 * bot-protection challenge, a refusal (401 or 403) from Substack whose JSON
 * body has the type `reauthentication_required` (`unauthenticated`, no verdict
 * on the session), any other refusal (left to the caller), `not_found`, any
 * other status outside 2xx, and a body that is not JSON. The refusal, the
 * `not_found` and the other status give `details.substack_type` when
 * Substack's body names its type (see `refusalType`).
 * `write` is true for a request that changes something. For it, a 2xx with
 * no body at all is `null`. What leaves open whether it was carried out is
 * `uncertain` instead of `upstream_error`: a status outside 2xx that is not
 * a 4xx (a 4xx is Substack refusing the request), and a 2xx body that is not
 * JSON.
 */
export function judgeReply(response: TransportResponse, url: URL, now: number, write: boolean): Judgement {
  const { status } = response
  const at = where(url)
  if (status === TOO_MANY_REQUESTS) {
    const until = now + retryAfterSeconds(response.headers["retry-after"]) * MS_PER_SECOND
    const retryAt = new Date(until).toISOString()
    const message = `${at} is rate limited; do not call it again before ${retryAt}.`
    return failed(failure("rate_limited", "substack", message, { retry_at: retryAt }), until)
  }
  if (isChallenge(response)) {
    const message = `${at} answered with a bot-protection challenge, which is not solved; try again later.`
    return failed(failure("upstream_error", "challenge", message))
  }
  const ok = status >= 200 && status < 300
  const type = ok ? undefined : refusalType(response, url)
  if (REFUSED_STATUSES.has(status)) {
    if (type === REAUTHENTICATION_TYPE) return failed(reauthenticationRequired(at, status))
    const message = `${at} is not available to this account.`
    const forbidden = new ToolError("forbidden", message, { details: withType({ status }, type) })
    return { kind: "refused", status, forbidden }
  }
  if (status === NOT_FOUND) {
    const options = type === undefined ? {} : { details: { substack_type: type } }
    return failed(new ToolError("not_found", `${at} was not found.`, options))
  }
  if (!ok) {
    const refused = status >= CLIENT_ERROR_MIN && status <= CLIENT_ERROR_MAX
    const message = `${at} answered with status ${status}.`
    return failed(upstreamOrUncertain(write && !refused, "status", message, withType({ status }, type)))
  }
  if (write && response.body.length === 0) return { kind: "ok", value: null }
  try {
    return { kind: "ok", value: JSON.parse(response.body.toString("utf8")) }
  } catch {
    return failed(upstreamOrUncertain(write, "not_json", `${at} did not answer with JSON.`))
  }
}
