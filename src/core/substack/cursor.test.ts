import { describe, expect, test } from "bun:test"
import { Buffer } from "node:buffer"
import { ToolError } from "../errors"
import { decodeCursor, encodeCursor, MAX_CURSOR_LENGTH, type CursorScope } from "./cursor"

const SCOPE: CursorScope = { read: "archive", args: { publication: "ann.substack.com", query: null } }

const b64 = (text: string): string => Buffer.from(text, "utf8").toString("base64url")

function refusal(run: () => unknown): ToolError {
  try {
    run()
  } catch (error) {
    if (error instanceof ToolError) return error
    throw error
  }
  throw new Error("expected a ToolError")
}

describe("cursor", () => {
  test("carries Substack's own cursor back", () => {
    const own = "eyJwb3N0X2RhdGUiOiIyMDI2LTExLTMwVDE5OjM3OjQ5LjUyMjAxMVoifQ=="
    expect(decodeCursor(encodeCursor(SCOPE, own), SCOPE)).toBe(own)
  })

  test("is base64url of compact JSON with the digest of the arguments", () => {
    const body = JSON.parse(Buffer.from(encodeCursor(SCOPE, "x"), "base64url").toString("utf8"))
    expect(Object.keys(body)).toEqual(["v", "r", "a", "c"])
    expect(body).toMatchObject({ v: 1, r: "archive", c: "x" })
    expect(body.a).toHaveLength(22)
  })

  test("the digest does not depend on the order of the arguments", () => {
    const swapped: CursorScope = { read: "archive", args: { query: null, publication: "ann.substack.com" } }
    expect(encodeCursor(swapped, "x")).toBe(encodeCursor(SCOPE, "x"))
  })

  test("refuses another read and other arguments without echoing either", () => {
    const cursor = encodeCursor(SCOPE, "x")
    const other = refusal(() => decodeCursor(cursor, { ...SCOPE, read: "other" }))
    const args = refusal(() =>
      decodeCursor(cursor, { read: "archive", args: { publication: "bob-secret.substack.com", query: null } }),
    )
    for (const error of [other, args]) {
      expect(error.code).toBe("invalid_argument")
      expect(error.message).toContain("a cursor continues only the read and the arguments that gave it.")
      expect(error.message).not.toContain("bob-secret")
      expect(error.message).not.toContain(cursor)
    }
  })

  test("a query added or changed is another set of arguments", () => {
    const cursor = encodeCursor(SCOPE, "x")
    const added: CursorScope = { read: "archive", args: { publication: "ann.substack.com", query: "ai" } }
    expect(refusal(() => decodeCursor(cursor, added)).code).toBe("invalid_argument")
  })

  test.each([
    ["not base64url", "!!not base64!!"],
    ["padded", `${encodeCursor(SCOPE, "x")}=`],
    ["not JSON", b64("nope")],
    ["not an object", b64("[1]")],
    ["a missing key", b64(JSON.stringify({ v: 1, r: "archive", a: "x" }))],
    ["an unknown key", b64(JSON.stringify({ v: 1, r: "archive", a: "x", c: "y", z: 1 }))],
    ["another version", b64(JSON.stringify({ v: 2, r: "archive", a: "x", c: "y" }))],
    ["a wrong type", b64(JSON.stringify({ v: 1, r: "archive", a: "x", c: 5 }))],
    ["keys out of order", b64(JSON.stringify({ r: "archive", v: 1, a: "x", c: "y" }))],
    ["whitespace", b64('{"v": 1,"r":"archive","a":"x","c":"y"}')],
    ["empty", ""],
  ])("refuses %s as malformed", (_name, cursor) => {
    const error = refusal(() => decodeCursor(cursor, SCOPE))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).toContain("a cursor continues only the read and the arguments that gave it.")
  })

  test("refuses a cursor Substack gave that is too long to carry", () => {
    const error = refusal(() => encodeCursor(SCOPE, "x".repeat(MAX_CURSOR_LENGTH)))
    expect(error.code).toBe("upstream_error")
  })

  test("carries an own cursor up to the limit", () => {
    const own = "x".repeat(1400)
    expect(encodeCursor(SCOPE, own).length).toBeLessThanOrEqual(MAX_CURSOR_LENGTH)
  })
})
