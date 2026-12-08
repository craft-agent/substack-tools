import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { em, footnote, footnoteAnchor, p, text } from "./builders.testing"
import { MAX_FOOTNOTE_ANCHORS } from "./footnotes"
import { blocksOf, convert } from "./from-markdown.testing"
import { nodeMarker } from "./marker"

describe("markdownToDocument footnotes", () => {
  test("one reference and its definition", () => {
    const result = convert("A claim[^1] with a note.\n\n[^1]: The note.")
    expect(result.document.content).toEqual([
      p(text("A claim"), footnoteAnchor(1), text(" with a note.")),
      footnote(1, p(text("The note."))),
    ])
    expect(result.unconverted).toEqual([])
  })

  test("references are numbered in the order they stand, not the order they are defined", () => {
    expect(blocksOf("x[^b] y[^a]\n\n[^a]: A\n\n[^b]: B")).toEqual([
      p(text("x"), footnoteAnchor(1), text(" y"), footnoteAnchor(2)),
      footnote(1, p(text("B"))),
      footnote(2, p(text("A"))),
    ])
  })

  test("a reference used twice gives two anchors and two footnotes, each with its own nodes", () => {
    const blocks = blocksOf("a[^1] b[^1]\n\n[^1]: note")
    expect(blocks).toEqual([
      p(text("a"), footnoteAnchor(1), text(" b"), footnoteAnchor(2)),
      footnote(1, p(text("note"))),
      footnote(2, p(text("note"))),
    ])
    expect(blocks[1]!.content![0]).not.toBe(blocks[2]!.content![0])
  })

  test("a definition of two paragraphs", () => {
    expect(blocksOf("a[^1]\n\n[^1]: first\n\n    second")).toEqual([
      p(text("a"), footnoteAnchor(1)),
      footnote(1, p(text("first")), p(text("second"))),
    ])
  })

  test("a footnote holds Markdown", () => {
    expect(blocksOf("a[^1]\n\n[^1]: *note* and [link](https://example.com/n)")[1]!.content![0]!.content![0]).toEqual(
      text("note", em()),
    )
  })

  test("an inline footnote is a reference whose definition is one paragraph", () => {
    expect(blocksOf("a^[an *inline* note]")).toEqual([
      p(text("a"), footnoteAnchor(1)),
      footnote(1, p(text("an "), text("inline", em()), text(" note"))),
    ])
  })

  test("a footnote that cites another gets that one numbered after, and appended after", () => {
    expect(blocksOf("a[^1] b[^3]\n\n[^1]: one[^2]\n\n[^2]: two\n\n[^3]: three")).toEqual([
      p(text("a"), footnoteAnchor(1), text(" b"), footnoteAnchor(2)),
      footnote(1, p(text("one"), footnoteAnchor(3))),
      footnote(2, p(text("three"))),
      footnote(3, p(text("two"))),
    ])
  })

  test("a footnote that cites itself, or a cycle, leaves the reference as text", () => {
    expect(blocksOf("a[^1]\n\n[^1]: self[^1]")).toEqual([
      p(text("a"), footnoteAnchor(1)),
      footnote(1, p(text("self[^1]"))),
    ])
    expect(blocksOf("a[^1]\n\n[^1]: one[^2]\n\n[^2]: two[^1]")).toEqual([
      p(text("a"), footnoteAnchor(1)),
      footnote(1, p(text("one"), footnoteAnchor(2))),
      footnote(2, p(text("two[^1]"))),
    ])
  })

  test("a definition never referenced is listed and not built", () => {
    const result = convert("text\n\n[^1]: unused")
    expect(result.document.content).toEqual([p(text("text"))])
    expect(result.unconverted).toEqual([{ kind: "footnote_without_reference", line: 3 }])
  })

  test("a definition only an unreferenced definition cites is unreferenced too", () => {
    const result = convert("text\n\n[^1]: one[^2]\n\n[^2]: two")
    expect(result.document.content).toEqual([p(text("text"))])
    expect(result.unconverted).toEqual([
      { kind: "footnote_without_reference", line: 3 },
      { kind: "footnote_without_reference", line: 5 },
    ])
  })

  test("a reference with no definition is text", () => {
    expect(blocksOf("a[^missing]")).toEqual([p(text("a[^missing]"))])
  })

  test("what a footnote could not convert is listed once, however often it is cited", () => {
    const result = convert("a[^1] b[^1]\n\n[^1]: <b>x</b>\n\nlast <u>y</u>")
    expect(result.unconverted).toEqual([
      { kind: "html", line: 3 },
      { kind: "html", line: 3 },
      { kind: "html", line: 5 },
      { kind: "html", line: 5 },
    ])
  })

  test("kept nodes in a footnote are kept after the body's, once for each copy", () => {
    const marker = nodeMarker({ type: "paywall" })
    const result = convert(`a[^1] b[^1]\n\n[^1]: n ${marker}\n\n${marker}`)
    expect(result.kept).toEqual([{ type: "paywall" }, { type: "paywall" }, { type: "paywall" }])
  })

  test("a footnote that is copied too often is refused, without echoing the Markdown", () => {
    const depth = Math.ceil(Math.log2(MAX_FOOTNOTE_ANCHORS)) + 1
    const lines = ["start [^f0]"]
    for (let level = 0; level < depth; level += 1) lines.push(`[^f${level}]: [^f${level + 1}][^f${level + 1}] secret`)
    lines.push(`[^f${depth}]: end`)
    try {
      convert(lines.join("\n\n"))
    } catch (error) {
      expect(error).toBeInstanceOf(ToolError)
      expect((error as ToolError).details).toEqual({ reason: "too_many_footnotes", limit: MAX_FOOTNOTE_ANCHORS })
      expect((error as ToolError).message).not.toContain("secret")
      return
    }
    throw new Error("expected a ToolError")
  })
})
