import { isAbortError, isToolError, ToolError } from "../errors"
import { parseCookies } from "./cookie-string"

/** What every secret found in a text is replaced with. */
export const MASK = "[masked]"

/** A value shorter than this is not masked: a browser's flags and counters (`1`, `true`) would blank ordinary text. */
export const MIN_SECRET_LENGTH = 8

/** What an error that is not a `ToolError` is reported as when it cannot be turned into text. */
const UNKNOWN_ERROR_TEXT = "An unknown error occurred."

/** `decodeURIComponent` of `value`, or `value` itself when it is not valid percent-encoding. */
function urlDecoded(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * What to mask for a cookie string: the whole trimmed text, and of every pair
 * its value as given, URL-decoded and URL-encoded (each only when it differs).
 * Anything under `MIN_SECRET_LENGTH` characters is dropped; the rest has no
 * duplicates and is ordered longest first, so a longer secret is replaced
 * before a shorter one it contains.
 */
export function cookieSecrets(text: string): string[] {
  const secrets = [text.trim()]
  for (const value of parseCookies(text).values()) {
    secrets.push(value, urlDecoded(value), encodeURIComponent(value))
  }
  return [...new Set(secrets.filter((secret) => secret.length >= MIN_SECRET_LENGTH))].sort(
    (a, b) => b.length - a.length,
  )
}

/** `text` with every occurrence of each secret replaced by `MASK`, in the order given; no secret is read as a pattern. */
export function maskText(text: string, secrets: readonly string[]): string {
  return secrets.reduce((masked, secret) => (secret === "" ? masked : masked.split(secret).join(MASK)), text)
}

function maskAny(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === "string") return maskText(value, secrets)
  if (Array.isArray(value)) return value.map((item) => maskAny(item, secrets))
  if (value === null || typeof value !== "object" || ArrayBuffer.isView(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [maskText(key, secrets), maskAny(item, secrets)]),
  )
}

/**
 * A deep copy of `value` with every string masked: array items, object values
 * and object keys. Other values pass through, bytes as they are. The input is
 * never changed, a frozen one included; an object that is not an array is
 * copied as a plain object of its own enumerable properties.
 */
export function maskValue<T>(value: T, secrets: readonly string[]): T {
  return maskAny(value, secrets) as T
}

function errorText(error: unknown): string {
  try {
    return error instanceof Error ? error.message : String(error)
  } catch {
    return UNKNOWN_ERROR_TEXT
  }
}

/**
 * What may leave the client in place of `error`, without its `cause`, which
 * can hold a secret:
 * - an abort: the error itself;
 * - a `ToolError`: a new one with its code, and its message and details masked;
 * - anything else: an `internal_error` with the masked text of its message.
 */
export function maskError(error: unknown, secrets: readonly string[]): unknown {
  if (isAbortError(error)) return error
  if (isToolError(error)) {
    return new ToolError(error.code, maskText(error.message, secrets), {
      details: error.details === undefined ? undefined : maskValue({ ...error.details }, secrets),
    })
  }
  return new ToolError("internal_error", maskText(errorText(error), secrets))
}
