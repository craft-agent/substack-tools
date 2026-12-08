import { decodeCursor, encodeCursor, invalidCursor, type CursorScope } from "./cursor"

/** The furthest offset a read pages to: a list that goes on past it ends there, so a loop of pages always stops. */
export const MAX_OFFSET = 5000

/** An integer written canonically: digits only, no sign and no leading zero. */
const CANONICAL_INTEGER = /^[1-9][0-9]*$/

/**
 * The offset `cursor` continues from: 0 without a cursor. The cursor's own
 * part must be the digits of an integer from 1 to `MAX_OFFSET`, as
 * `nextOffsetCursor` writes it, or the cursor fails as any malformed one does
 * (`invalid_argument`, never echoing it) and so does one of another read or
 * with other arguments.
 */
export function decodeOffset(cursor: string | undefined, scope: CursorScope): number {
  if (cursor === undefined) return 0
  const own = decodeCursor(cursor, scope)
  const offset = CANONICAL_INTEGER.test(own) ? Number(own) : 0
  if (offset < 1 || offset > MAX_OFFSET) throw invalidCursor("The cursor is not one this tool gave")
  return offset
}

/**
 * The cursor that continues `scope` after a page of `received` items read from
 * `offset`: null when `more` is false, the page was empty, or the next offset
 * would pass `MAX_OFFSET`.
 */
export function nextOffsetCursor(scope: CursorScope, offset: number, received: number, more: boolean): string | null {
  const next = offset + received
  return more && received > 0 && next <= MAX_OFFSET ? encodeCursor(scope, String(next)) : null
}
