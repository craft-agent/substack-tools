import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { br, li, p, quote, strong, text, ul } from "./builders.testing"
import { convert } from "./from-markdown.testing"
import { attrsMarker, nodeMarker } from "./marker"
import type { DocNode } from "./node"

const PAYWALL: DocNode = { type: "paywall" }
const MARKER = nodeMarker(PAYWALL)

/** The blocks `markdown` makes, and the nodes it reads from markers. */
function read(markdown: string): { blocks: DocNode[]; kept: DocNode[] } {
  const result = convert(markdown)
  return { blocks: result.document.content ?? [], kept: result.kept }
}

describe("markdownToDocument a node marker that starts a line", () => {
  test("followed by text it is inline: the line is a paragraph", () => {
    expect(read(`${MARKER} text`)).toEqual({ blocks: [p(PAYWALL, text(" text"))], kept: [PAYWALL] })
  })

  test("followed by something that is not text but is not blank either", () => {
    expect(read(`${MARKER} **bold**`).blocks).toEqual([p(PAYWALL, text(" "), text("bold", strong()))])
    expect(read(`${MARKER}**bold**`).blocks).toEqual([p(PAYWALL, text("bold", strong()))])
    expect(read(`${MARKER}\\\nb`).blocks).toEqual([p(PAYWALL, br(), text("b"))])
  })

  test("indented by one to three spaces", () => {
    for (const indent of [" ", "  ", "   "]) {
      expect(read(`${indent}${MARKER} text`).blocks).toEqual([p(PAYWALL, text(" text"))])
    }
  })

  test("indented by four it is code, as before", () => {
    expect(read(`    ${MARKER} text`).blocks).toEqual([
      { type: "code_block", attrs: { language: null }, content: [text(`${MARKER} text`)] },
    ])
  })

  test("in a list item and in a quote", () => {
    expect(read(`- ${MARKER} text`).blocks).toEqual([ul(li(p(PAYWALL, text(" text"))))])
    expect(read(`> ${MARKER} text`).blocks).toEqual([quote(p(PAYWALL, text(" text")))])
    expect(read(`- a\n  ${MARKER} text`).blocks).toEqual([ul(li(p(text("a "), PAYWALL, text(" text"))))])
  })

  test("after a hard break and after a line of the paragraph", () => {
    expect(read(`a\\\n${MARKER} b`).blocks).toEqual([p(text("a"), br(), PAYWALL, text(" b"))])
    expect(read(`a\n${MARKER} b`).blocks).toEqual([p(text("a "), PAYWALL, text(" b"))])
  })

  test("its node is kept, in order with the others", () => {
    const result = read(`${MARKER} a\n\n${nodeMarker({ type: "button" })}\n\nb ${MARKER}`)
    expect(result.kept).toEqual([PAYWALL, { type: "button" }, PAYWALL])
  })

  test("alone on its line it is a block, as before, and so with nothing but spaces after it", () => {
    expect(read(MARKER)).toEqual({ blocks: [PAYWALL], kept: [PAYWALL] })
    expect(read(`${MARKER}   `).blocks).toEqual([PAYWALL])
    expect(read(`${MARKER}\t`).blocks).toEqual([PAYWALL])
    expect(read(`a\n\n${MARKER}\n\nb`).blocks).toEqual([p(text("a")), PAYWALL, p(text("b"))])
  })

  test("an attributes marker followed by text is still refused", () => {
    try {
      convert(`${attrsMarker({ textAlign: "center" })} text`)
    } catch (error) {
      expect(error).toBeInstanceOf(ToolError)
      expect((error as ToolError).details).toEqual({ reason: "unreadable_marker" })
      return
    }
    throw new Error("expected a ToolError")
  })

  test("an ordinary comment followed by text is still dropped and listed", () => {
    const result = convert("<!-- note --> text")
    expect(result.document.content).toBeUndefined()
    expect(result.unconverted).toEqual([{ kind: "html", line: 1 }])
  })

  test("a marker that cannot be read, followed by text, is refused as in a line", () => {
    expect(() => convert("<!-- substack-node:v1 !!! --> text")).toThrow(ToolError)
  })
})
