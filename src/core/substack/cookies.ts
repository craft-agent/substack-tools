import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { open } from "node:fs/promises"
import { Buffer } from "node:buffer"
import { ToolError } from "../errors"
import type { ErrorCode } from "../errors"
import type { LabelPaths } from "./labels"
import { parseCookies } from "./cookie-string"
import { cookieSecrets } from "./mask"
import { isMissingPath } from "./missing-path"

export { parseCookies }

/** Where a label's cookies come from: the environment variable, or the label's cookie file. */
export type CookieSource = "variable" | "file"

/** What the client holds of a session. Nothing here may reach a result, an error or a log. */
export type Cookies = {
  source: CookieSource
  /** The `Cookie` header to send: every pair given, as `name=value; name=value`. */
  header: string
  /** The first 12 hex digits of the SHA-256 of the `substack.sid` value (UTF-8, as given, not URL-decoded). */
  fingerprint: string
  /** What to mask in anything that leaves the client (see mask.ts). */
  secrets: readonly string[]
}

/** The cookie that is the session. */
export const SESSION_COOKIE = "substack.sid"

/** Permission bits of group and others; a cookie file may have none of them. */
const GROUP_OTHER_BITS = 0o077

/** The most a cookie file may hold; anything larger is not a cookie string. */
const MAX_COOKIE_FILE_BYTES = 64 * 1024

/** How many hex characters of the SHA-256 the fingerprint keeps. */
const FINGERPRINT_LENGTH = 12

/** The errors `open` gives for a link when it is asked not to follow one. */
const LINK_ERRORS = ["ELOOP", "EMLINK"]

/** What opening a file the user may not read fails with. */
const DENIED_ERRORS = ["EACCES", "EPERM"]

/**
 * Opened without following a link, and without waiting for a writer should
 * the path be a FIFO, which the descriptor's `stat` then refuses.
 */
const OPEN_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK

/** The name of the variable that holds a label's cookies. */
export function cookieVariable(envPrefix: string, label: string): string {
  return `${envPrefix}_COOKIES_${label.toUpperCase()}`
}

/** Whether `text` holds `substack.sid` with a value that is not empty. */
export function hasSessionCookie(text: string): boolean {
  return parseCookies(text).has(SESSION_COOKIE)
}

/** A failure a caller can branch on by `details.reason`, carrying nothing of a cookie. */
function cookieError(code: ErrorCode, message: string, details: Record<string, string>): ToolError {
  return new ToolError(code, message, { details })
}

/** The cookies in `text`, or `unauthenticated` saying `what` lacks the session cookie. */
function cookiesOf(text: string, source: CookieSource, what: string): Cookies {
  const pairs = parseCookies(text)
  const session = pairs.get(SESSION_COOKIE)
  if (session === undefined) {
    throw cookieError("unauthenticated", `${what} does not hold ${SESSION_COOKIE}.`, { reason: "invalid", source })
  }
  return {
    source,
    header: [...pairs].map(([name, value]) => `${name}=${value}`).join("; "),
    fingerprint: createHash("sha256").update(session, "utf8").digest("hex").slice(0, FINGERPRINT_LENGTH),
    secrets: cookieSecrets(text),
  }
}

/** The cookies held in `text`, read from `source`; throws `unauthenticated` when `substack.sid` is missing. */
export function cookiesFrom(text: string, source: CookieSource): Cookies {
  return cookiesOf(text, source, "The cookie text")
}

function unreadableFile(path: string, problem: string): ToolError {
  return cookieError(
    "forbidden",
    `The cookie file ${path} ${problem}; it must be a regular file of mode 600, not a link.`,
    { reason: "unreadable", source: "file" },
  )
}

/**
 * The text of the cookie file, or `undefined` when it is not there. The
 * opened descriptor is judged, never the path, so the file checked is the
 * file read.
 */
async function readCookieFile(path: string): Promise<string | undefined> {
  let handle
  try {
    handle = await open(path, OPEN_FLAGS)
  } catch (error) {
    if (isMissingPath(error)) return undefined
    const code = (error as NodeJS.ErrnoException).code ?? ""
    if (LINK_ERRORS.includes(code)) throw unreadableFile(path, "is a link")
    if (DENIED_ERRORS.includes(code)) throw unreadableFile(path, "cannot be opened by this user")
    throw error
  }
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw unreadableFile(path, "is not a regular file")
    if (stat.mode & GROUP_OTHER_BITS) {
      throw unreadableFile(path, `can be reached by other users (mode ${(stat.mode & 0o777).toString(8)})`)
    }
    // One byte more than the limit tells a file at the limit from one over it.
    const buffer = Buffer.alloc(MAX_COOKIE_FILE_BYTES + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length)
      if (bytesRead === 0) break
      length += bytesRead
    }
    if (length > MAX_COOKIE_FILE_BYTES) throw unreadableFile(path, `is larger than ${MAX_COOKIE_FILE_BYTES} bytes`)
    return buffer.toString("utf8", 0, length)
  } finally {
    await handle.close()
  }
}

/**
 * The label's cookies: the variable when it is set and not blank, and the
 * file is then not opened; else the cookie file.
 *
 * Without either, `unauthenticated` with `details.reason` `missing`; without
 * `substack.sid` in what was read, `unauthenticated` with `invalid`; a cookie
 * file that is a link, not a regular file, reachable by group or others or
 * over 64 KiB, `forbidden` with `unreadable`, and nothing of it read.
 * `details.source` names where the cookies were looked for. No message or
 * detail holds any part of a cookie.
 */
export async function readCookies(options: {
  paths: LabelPaths
  variable: string
  env: Readonly<Record<string, string | undefined>>
}): Promise<Cookies> {
  const { paths, variable, env } = options
  const fromVariable = env[variable]
  if (fromVariable !== undefined && fromVariable.trim() !== "") {
    return cookiesOf(fromVariable, "variable", `\`${variable}\``)
  }

  const fromFile = await readCookieFile(paths.cookies)
  if (fromFile === undefined) {
    throw cookieError(
      "unauthenticated",
      `No cookies for account "${paths.label}": ${variable} is not set and there is no cookie file.`,
      { reason: "missing", account: paths.label, variable },
    )
  }
  return cookiesOf(fromFile, "file", `The cookie file ${paths.cookies}`)
}
