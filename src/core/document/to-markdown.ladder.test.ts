import { describe, expect, test } from "bun:test"
import { codeBlock, doc, footnote, footnoteAnchor, hr, li, p, quote, strong, text, ul } from "./builders.testing"
import { ToolError } from "../errors"
import { markdownToDocument } from "./from-markdown"
import { sameJson } from "./canonical"
import { nodeMarker } from "./marker"
import type { DocNode } from "./node"
import { documentToMarkdown, writeAsMarkers } from "./to-markdown"
import { roundTrips } from "./to-markdown.testing"

/** The error `documentToMarkdown` throws for `document`. */
function refusal(document: DocNode): ToolError {
  try {
    documentToMarkdown(document)
  } catch (error) {
    if (error instanceof ToolError) return error
    throw error
  }
  throw new Error("expected a ToolError")
}

describe("documentToMarkdown text blocks", () => {
  test("a text block that delimiters give wrong is written again with tags", () => {
    const document = doc(p(text("Finished.", strong()), text("Next")))
    expect(documentToMarkdown(document).markdown).toBe("<strong>Finished.</strong>Next\n")
    expect(roundTrips(document)).toBe(true)
  })

  test("a text block that no tag helps is a node marker, and its neighbours stay Markdown", () => {
    const broken = p(text("x\ny"))
    const document = doc(p(text("a")), broken, p(text("c")))
    const result = documentToMarkdown(document)
    expect(result.markdown).toBe(`a\n\n${nodeMarker(broken)}\n\nc\n`)
    expect(result.kept).toEqual([broken])
    expect(roundTrips(document)).toBe(true)
  })

  test("a text block deep in a list item or a quote is the one that becomes a marker", () => {
    const broken = p(text("x\ny"))
    const document = doc(ul(li(p(text("a")), quote(broken, p(text("b"))))))
    const result = documentToMarkdown(document)
    expect(result.markdown).toBe(`- a\n\n  > ${nodeMarker(broken)}\n  >\n  > b\n`)
    expect(result.kept).toEqual([broken])
  })

  test("a text block with an anchor is read back with a throwaway definition, and keeps its tags", () => {
    const document = doc(p(text("Done.", strong()), text("x"), footnoteAnchor(1)), footnote(1, p(text("note"))))
    expect(documentToMarkdown(document).markdown).toBe("<strong>Done.</strong>x[^1]\n\n[^1]: note\n")
    expect(roundTrips(document)).toBe(true)
  })
})

describe("documentToMarkdown top-level blocks", () => {
  test("a block that does not read back alone is a marker while its neighbours stay Markdown", () => {
    const rule = ul(li(hr()))
    const document = doc(p(text("a")), rule, p(text("c")))
    const result = documentToMarkdown(document)
    expect(result.markdown).toBe(`a\n\n${nodeMarker(rule)}\n\nc\n`)
    expect(result.kept).toEqual([rule])
  })

  test("a code block the reader would change is a marker", () => {
    const carriage = codeBlock(null, "a\rb")
    const result = documentToMarkdown(doc(p(text("a")), carriage, p(text("c"))))
    expect(result.markdown).toBe(`a\n\n${nodeMarker(carriage)}\n\nc\n`)
  })

  test("a list too deep for the parser to read is a marker as a whole", () => {
    let deep: DocNode = p(text("x"))
    for (let level = 0; level < 30; level += 1) deep = ul(li(deep))
    const result = documentToMarkdown(doc(deep))
    expect(result.kept).toEqual([deep])
  })
})

describe("documentToMarkdown footnotes", () => {
  test("footnotes in order and at the end are Markdown", () => {
    const document = doc(
      p(text("a"), footnoteAnchor(1), text("b"), footnoteAnchor(2)),
      footnote(1, p(text("x"))),
      footnote(2, p(text("y"))),
    )
    const result = documentToMarkdown(document)
    expect(result.markdown).toBe("a[^1]b[^2]\n\n[^1]: x\n\n[^2]: y\n")
    expect(result.kept).toEqual([])
  })

  test("footnotes out of order are carried in markers, anchors and footnotes alike, and the text stays Markdown", () => {
    const first = footnoteAnchor(2)
    const second = footnoteAnchor(1)
    const one = footnote(1, p(text("x")))
    const two = footnote(2, p(text("y")))
    const document = doc(p(text("a"), first, text("b"), second), one, two)
    const result = documentToMarkdown(document)
    expect(result.markdown).toBe(
      `a${nodeMarker(first)}b${nodeMarker(second)}\n\n${nodeMarker(one)}\n\n${nodeMarker(two)}\n`,
    )
    expect(result.kept).toEqual([first, second, one, two])
    expect(roundTrips(document)).toBe(true)
  })

  test("a footnote that is not at the end is carried, since the reader would move it", () => {
    const anchor = footnoteAnchor(1)
    const note = footnote(1, p(text("x")))
    const document = doc(p(text("a"), anchor), note, p(text("b")))
    const result = documentToMarkdown(document)
    expect(result.markdown).toBe(`a${nodeMarker(anchor)}\n\n${nodeMarker(note)}\n\nb\n`)
    expect(roundTrips(document)).toBe(true)
  })

  test("a footnote nobody cites is carried, since the reader would drop it", () => {
    const note = footnote(1, p(text("x")))
    const result = documentToMarkdown(doc(p(text("a")), note))
    expect(result.markdown).toBe(`a\n\n${nodeMarker(note)}\n`)
    expect(result.kept).toEqual([note])
  })

  test("more references than the reader allows are carried", () => {
    const count = 1001
    const blocks = Array.from({ length: count }, (_, index) => p(text("a"), footnoteAnchor(index + 1)))
    const notes = Array.from({ length: count }, (_, index) => footnote(index + 1, p(text("n"))))
    const document = doc(...blocks, ...notes)
    const result = documentToMarkdown(document)
    expect(result.kept).toHaveLength(2 * count)
    expect(roundTrips(document)).toBe(true)
  })
})

describe("documentToMarkdown last resort", () => {
  test("every block as a node marker reads back whatever the blocks are", () => {
    const blocks = [
      p(text("a", strong()), footnoteAnchor(3)),
      footnote(2, p(text("x"))),
      ul(li(hr())),
      p(),
      { type: "paywall" },
    ]
    const result = writeAsMarkers(blocks)
    expect(result.blocks).toEqual(blocks.map(nodeMarker))
    expect(result.kept).toEqual(blocks)
    const read = markdownToDocument(result.markdown)
    expect(sameJson(read.document, doc(...blocks))).toBe(true)
    expect(sameJson(read.kept, blocks)).toBe(true)
  })

  test("a document that has no content gives nothing", () => {
    for (const empty of [{ type: "doc" }, { type: "doc", content: [] }]) {
      expect(documentToMarkdown(empty)).toEqual({ markdown: "", blocks: [], kept: [] })
    }
  })

  test("a root that Markdown cannot rebuild is refused without echoing the document", () => {
    for (const root of [
      { type: "doc", attrs: { x: 1 }, content: [p(text("secret words"))] },
      { type: "doc", extra: true, content: [p(text("secret words"))] },
      { type: "paragraph", content: [text("secret words")] },
    ]) {
      const error = refusal(root)
      expect(error.code).toBe("upstream_error")
      expect(error.details).toEqual({ reason: "unexpected_document" })
      expect(error.message).not.toContain("secret")
    }
  })
})
