import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { doc, li, p, text, ul } from "./builders.testing"
import { FIXTURES } from "./fixtures.testing"
import { MAX_DOCUMENT_DEPTH, MAX_DOCUMENT_NODES, parseDocument, walkNodes, type DocNode } from "./node"

function refusal(value: unknown): ToolError {
  try {
    parseDocument(value)
  } catch (error) {
    if (error instanceof ToolError) return error
    throw error
  }
  throw new Error("expected a ToolError")
}

/** A document of `depth` levels in all, the root being the first. */
function nested(depth: number): DocNode {
  let node: DocNode = { type: "leaf" }
  for (let level = 2; level < depth; level += 1) node = { type: "wrap", content: [node] }
  return { type: "doc", content: depth > 1 ? [node] : [] }
}

describe("parseDocument", () => {
  test("accepts every fixture and returns the same value", () => {
    for (const fixture of Object.values(FIXTURES)) expect(parseDocument(fixture)).toBe(fixture)
  })

  test("accepts a document with no content and keeps unknown keys", () => {
    const value = { type: "doc", extra: { a: 1 } }
    expect(parseDocument(value)).toBe(value)
  })

  const malformed: Array<[string, unknown]> = [
    ["null", null],
    ["a string", "doc"],
    ["an array", [{ type: "doc" }]],
    ["a root that is not a doc", { type: "paragraph" }],
    ["a root with no type", { content: [] }],
    ["a blank type", { type: "doc", content: [{ type: "  " }] }],
    ["a type that is not a string", { type: "doc", content: [{ type: 3 }] }],
    ["a child that is not an object", { type: "doc", content: ["text"] }],
    ["content that is not an array", { type: "doc", content: {} }],
    ["attrs that are an array", { type: "doc", content: [{ type: "paragraph", attrs: [] }] }],
    ["attrs that are null", { type: "doc", attrs: null }],
    ["text that is not a string", { type: "doc", content: [{ type: "text", text: 4 }] }],
    ["marks that are not an array", { type: "doc", content: [{ type: "text", text: "a", marks: {} }] }],
    ["a mark that is not an object", { type: "doc", content: [{ type: "text", text: "a", marks: ["em"] }] }],
    ["a mark with a blank type", { type: "doc", content: [{ type: "text", text: "a", marks: [{ type: "" }] }] }],
    [
      "a mark with array attrs",
      { type: "doc", content: [{ type: "text", text: "a", marks: [{ type: "em", attrs: [] }] }] },
    ],
  ]

  test.each(malformed)("refuses %s without echoing it", (_name, value) => {
    const error = refusal(value)
    expect(error.code).toBe("upstream_error")
    expect(error.details).toEqual({ reason: "unexpected_document" })
  })

  test("never puts a value from the input in the message", () => {
    const error = refusal({ type: "doc", content: [{ type: "paragraph", attrs: "secret-value-123" }] })
    expect(error.message).not.toContain("secret-value-123")
    expect(JSON.stringify(error.details)).not.toContain("secret-value-123")
  })

  test("accepts the deepest document and refuses one level more", () => {
    expect(parseDocument(nested(MAX_DOCUMENT_DEPTH))).toBeDefined()
    expect(refusal(nested(MAX_DOCUMENT_DEPTH + 1)).details).toEqual({ reason: "unexpected_document" })
  })

  test("refuses a document nested far past the stack", () => {
    expect(refusal(nested(200_000)).code).toBe("upstream_error")
  })

  test("accepts the most nodes and refuses one more", () => {
    const leaves = (count: number): DocNode => ({
      type: "doc",
      content: Array.from({ length: count }, () => ({ type: "x" })),
    })
    expect(parseDocument(leaves(MAX_DOCUMENT_NODES - 1))).toBeDefined()
    expect(refusal(leaves(MAX_DOCUMENT_NODES)).code).toBe("upstream_error")
  })

  test("refuses a document that contains itself", () => {
    const loop: DocNode = { type: "doc", content: [] }
    loop.content!.push(loop)
    expect(refusal(loop).code).toBe("upstream_error")
  })
})

describe("walkNodes", () => {
  test("visits each node once, itself first, depth first in document order", () => {
    const document = doc(p(text("a"), text("b")), ul(li(p(text("c")))), p(text("d")))
    const visited = [...walkNodes(document)].map((node) => node.text ?? node.type)
    expect(visited).toEqual([
      "doc",
      "paragraph",
      "a",
      "b",
      "bullet_list",
      "list_item",
      "paragraph",
      "c",
      "paragraph",
      "d",
    ])
  })

  test("visits only the root of a node with no content", () => {
    expect([...walkNodes({ type: "doc" })]).toHaveLength(1)
  })
})
