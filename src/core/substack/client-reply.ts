import { ToolError, type ErrorCode, type ErrorDetails } from "../errors"
import type { TransportResponse } from "./transport"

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

/** The statuses that say the session was not accepted, or that the account may not see the thing. */
const REFUSED_STATUSES: ReadonlySet<number> = new Set([401, 403])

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

/** The session was not accepted: `unauthenticated`, `details.reason` `refused`. */
export function refusedSession(): ToolError {
  return failure("unauthenticated", "refused", "Substack did not accept the session cookies; sign in again.")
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
 * bot-protection challenge, a refusal (401 or 403, left to the caller),
 * `not_found`, any other status outside 2xx, and a body that is not JSON.
 * With `emptyIsNull` a 2xx with no body at all is `null`.
 */
export function judgeReply(response: TransportResponse, url: URL, now: number, emptyIsNull: boolean): Judgement {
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
  if (REFUSED_STATUSES.has(status)) {
    const message = `${at} is not available to this account.`
    return { kind: "refused", status, forbidden: new ToolError("forbidden", message, { details: { status } }) }
  }
  if (status === NOT_FOUND) return failed(new ToolError("not_found", `${at} was not found.`))
  if (status < 200 || status >= 300) {
    return failed(failure("upstream_error", "status", `${at} answered with status ${status}.`, { status }))
  }
  if (emptyIsNull && response.body.length === 0) return { kind: "ok", value: null }
  try {
    return { kind: "ok", value: JSON.parse(response.body.toString("utf8")) }
  } catch {
    return failed(failure("upstream_error", "not_json", `${at} did not answer with JSON.`))
  }
}
