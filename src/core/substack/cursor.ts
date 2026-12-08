import { Buffer } from "node:buffer"
import { createHash } from "node:crypto"
import { z } from "zod"
import { ToolError } from "../errors"

/** The longest `cursor` a call may carry, in characters. */
export const MAX_CURSOR_LENGTH = 2000

/** The only shape of cursor this package gives. */
const CURSOR_VERSION = 1

/** The characters of an arguments digest a cursor keeps: 22 base64url characters are 132 bits. */
const ARGS_DIGEST_LENGTH = 22

const cursorSchema = z.strictObject({
  v: z.literal(CURSOR_VERSION),
  r: z.string(),
  a: z.string(),
  c: z.string(),
})

type CursorBody = z.infer<typeof cursorSchema>

/** What a cursor continues: the read, and the arguments that decide what the read reads (never `limit`, `account` or `cursor`). */
export type CursorScope = { read: string; args: Readonly<Record<string, string | number | boolean | null>> }

/** The `invalid_argument` of a cursor that cannot continue the read, saying what is `wrong` with it. */
export function invalidCursor(wrong: string): ToolError {
  return new ToolError("invalid_argument", `${wrong}; a cursor continues only the read and the arguments that gave it.`)
}

/** `value` with the keys of every object sorted, so that equal arguments write the same JSON in any key order. */
function sortKeys(_key: string, value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

/** A digest of `args`: SHA-256 of its JSON with the keys sorted. */
function argsDigest(args: CursorScope["args"]): string {
  const json = JSON.stringify(args, sortKeys)
  return createHash("sha256").update(json, "utf8").digest("base64url").slice(0, ARGS_DIGEST_LENGTH)
}

/** The text a cursor with `body` is: base64url of its compact JSON. */
function write(body: CursorBody): string {
  return Buffer.from(JSON.stringify(body), "utf8").toString("base64url")
}

/**
 * The opaque cursor that continues `scope` from Substack's own cursor `own`.
 * `upstream_error` when it would be longer than `MAX_CURSOR_LENGTH`: Substack's
 * cursor was too long to carry.
 */
export function encodeCursor(scope: CursorScope, own: string): string {
  const cursor = write({ v: CURSOR_VERSION, r: scope.read, a: argsDigest(scope.args), c: own })
  if (cursor.length > MAX_CURSOR_LENGTH) {
    throw new ToolError("upstream_error", "Substack's cursor for the next page was too long to carry.")
  }
  return cursor
}

/**
 * Substack's own cursor inside `cursor`. A cursor continues only the read and
 * the arguments that gave it, so `invalid_argument` says what does not hold:
 * a cursor that is malformed, another read's, or the same read's with other
 * arguments. Neither the cursor nor an argument is echoed.
 */
export function decodeCursor(cursor: string, scope: CursorScope): string {
  const json = Buffer.from(cursor, "base64url")
  if (json.toString("base64url") !== cursor) throw invalidCursor("The cursor is not one this tool gave")
  let parsed: unknown
  try {
    parsed = JSON.parse(json.toString("utf8"))
  } catch {
    throw invalidCursor("The cursor is not one this tool gave")
  }
  const body = cursorSchema.safeParse(parsed)
  // Only what `encodeCursor` writes: a lenient decoder would also take a reordered or padded body.
  if (!body.success || write(body.data) !== cursor) throw invalidCursor("The cursor is not one this tool gave")
  if (body.data.r !== scope.read) throw invalidCursor("The cursor belongs to another read")
  if (body.data.a !== argsDigest(scope.args)) {
    throw invalidCursor("The cursor belongs to the same read with other arguments")
  }
  return body.data.c
}
