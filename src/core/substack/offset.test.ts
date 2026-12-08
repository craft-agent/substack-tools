import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { encodeCursor, type CursorScope } from "./cursor"
import { decodeOffset, MAX_OFFSET, nextOffsetCursor } from "./offset"

const SCOPE: CursorScope = { read: "published", args: { publication: null } }

function refusal(run: () => unknown): ToolError {
  try {
    run()
  } catch (error) {
    if (error instanceof ToolError) return error
    throw error
  }
  throw new Error("expected a ToolError")
}

describe("decodeOffset", () => {
  test("is 0 without a cursor", () => {
    expect(decodeOffset(undefined, SCOPE)).toBe(0)
  })

  test.each([1, 20, 4999, MAX_OFFSET])("reads back the offset %d", (offset) => {
    expect(decodeOffset(encodeCursor(SCOPE, String(offset)), SCOPE)).toBe(offset)
  })

  test.each(["0", "-5", "+5", "05", "5.0", "1e3", " 5", "5 ", "0x10", "", "abc", "5001", "99999999999999999999999"])(
    "refuses the own cursor %p as a malformed cursor",
    (own) => {
      const error = refusal(() => decodeOffset(encodeCursor(SCOPE, own), SCOPE))
      expect(error.code).toBe("invalid_argument")
      expect(error.message).toContain("The cursor is not one this tool gave")
      expect(error.message).toContain("a cursor continues only the read and the arguments that gave it.")
    },
  )

  test("never echoes the cursor", () => {
    const cursor = encodeCursor(SCOPE, "5001")
    const error = refusal(() => decodeOffset(cursor, SCOPE))
    expect(error.message).not.toContain(cursor)
    expect(error.message).not.toContain("5001")
  })

  test("refuses a cursor of another read or with other arguments", () => {
    const cursor = encodeCursor(SCOPE, "20")
    expect(refusal(() => decodeOffset(cursor, { ...SCOPE, read: "archive" })).code).toBe("invalid_argument")
    expect(
      refusal(() => decodeOffset(cursor, { read: "published", args: { publication: "bob.substack.com" } })).code,
    ).toBe("invalid_argument")
  })

  test("refuses text that is no cursor", () => {
    expect(refusal(() => decodeOffset("20", SCOPE)).code).toBe("invalid_argument")
    expect(refusal(() => decodeOffset("", SCOPE)).code).toBe("invalid_argument")
  })
})

describe("nextOffsetCursor", () => {
  test("continues from the offset plus the items received", () => {
    const cursor = nextOffsetCursor(SCOPE, 20, 20, true)
    expect(cursor).not.toBeNull()
    expect(decodeOffset(cursor!, SCOPE)).toBe(40)
  })

  test("is null when nothing more is expected or nothing came", () => {
    expect(nextOffsetCursor(SCOPE, 0, 20, false)).toBeNull()
    expect(nextOffsetCursor(SCOPE, 20, 0, true)).toBeNull()
  })

  test("goes as far as the cap and no further", () => {
    expect(decodeOffset(nextOffsetCursor(SCOPE, MAX_OFFSET - 50, 50, true)!, SCOPE)).toBe(MAX_OFFSET)
    expect(nextOffsetCursor(SCOPE, MAX_OFFSET - 50, 51, true)).toBeNull()
    expect(nextOffsetCursor(SCOPE, MAX_OFFSET, 1, true)).toBeNull()
  })
})
