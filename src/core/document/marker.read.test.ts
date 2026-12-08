import { describe, expect, test } from "bun:test"
import { Buffer } from "node:buffer"
import { ToolError } from "../errors"
import { readMarker } from "./marker"

const b64 = (text: string): string => Buffer.from(text, "utf8").toString("base64url")

const GOOD = b64('{"type":"paywall"}')

function refusal(html: string): ToolError {
  try {
    readMarker(html)
  } catch (error) {
    if (error instanceof ToolError) return error
    throw error
  }
  throw new Error("expected a ToolError")
}

describe("readMarker on a marker that cannot be read", () => {
  const corrupt: Array<[string, string]> = [
    ["a payload that is not base64url", "<!-- substack-node:v1 e30! -->"],
    ["a payload that does not re-encode to itself", "<!-- substack-node:v1 e31 -->"],
    [
      "a payload that is not UTF-8",
      `<!-- substack-node:v1 ${Buffer.from([0xff, 0xfe, 0x7b]).toString("base64url")} -->`,
    ],
    ["a payload that is not JSON", `<!-- substack-node:v1 ${b64("{not json")} -->`],
    ["a node that is an array", `<!-- substack-node:v1 ${b64("[]")} -->`],
    ["a node with no type", `<!-- substack-node:v1 ${b64('{"attrs":{}}')} -->`],
    ["a node with a blank type", `<!-- substack-node:v1 ${b64('{"type":" "}')} -->`],
    ["a node with a bad child", `<!-- substack-node:v1 ${b64('{"type":"a","content":[{"x":1}]}')} -->`],
    ["attrs that are an array", `<!-- substack-attrs:v1 ${b64("[1]")} -->`],
    ["attrs that are a string", `<!-- substack-attrs:v1 ${b64('"x"')} -->`],
    ["a wrong version", `<!-- substack-node:v2 ${GOOD} -->`],
    ["a wrong name", `<!-- substack-attrs:v3 ${GOOD} -->`],
    ["the name inside a longer comment", `<!-- see substack-node:v1 ${GOOD} for more -->`],
    ["text before the comment", `note <!-- substack-node:v1 ${GOOD} -->`],
    ["two markers in one string", `<!-- substack-node:v1 ${GOOD} --><!-- substack-node:v1 ${GOOD} -->`],
    ["a marker with no payload", "<!-- substack-node:v1 -->"],
    ["the name in plain text", "substack-attrs: whatever"],
  ]

  test.each(corrupt)("refuses %s", (_name, html) => {
    const error = refusal(html)
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "unreadable_marker" })
  })

  test.each(corrupt)("does not echo the text of %s", (_name, html) => {
    const error = refusal(html)
    expect(error.message).not.toContain(GOOD)
    expect(error.message).not.toContain("substack-")
    expect(error.message).not.toContain(html)
  })
})
