import { describe, expect, test } from "bun:test"
import { aligned, codeBlock, doc, h, latex, li, ol, p, quote, text, ul } from "./builders.testing"
import { plainImage } from "./from-markdown.testing"
import { attrsMarker, nodeMarker } from "./marker"
import type { DocNode } from "./node"
import { documentToMarkdown } from "./to-markdown"
import { markdownOf, roundTrips } from "./to-markdown.testing"

/** Checks `blocks` are written as `markdown` and read back as they were. */
function expectWritten(blocks: DocNode[], markdown: string): void {
  expect(markdownOf(...blocks)).toBe(markdown)
  expect(roundTrips(doc(...blocks))).toBe(true)
}

/** A paragraph that carries `attrs`, or none. */
const paragraphWith = (attrs: Record<string, unknown> | undefined, words: string): DocNode => ({
  type: "paragraph",
  ...(attrs === undefined ? {} : { attrs }),
  content: [text(words)],
})

describe("documentToMarkdown attributes", () => {
  test("a centred paragraph among left aligned ones has its alignment in a marker on the line after it", () => {
    expectWritten(
      [p(text("a")), aligned("center", text("b")), p(text("c"))],
      `a\n\nb\n${attrsMarker({ textAlign: "center" })}\n\nc\n`,
    )
  })

  test("a right-aligned heading among others", () => {
    expectWritten(
      [h(1, text("a")), h(2, text("b")), { ...h(3, text("c")), attrs: { level: 3, textAlign: "right" } }],
      `# a\n\n## b\n\n### c\n${attrsMarker({ textAlign: "right" })}\n`,
    )
  })

  test("the alignment every block has is not written", () => {
    expectWritten([aligned("center", text("a")), aligned("center", text("b"))], "a\n\nb\n")
  })

  test("an ordered list with its own `type` among lists with the editor's", () => {
    const lettered = { ...ol(1, li(p(text("b")))), attrs: { start: 1, order: 1, type: "a" } }
    expectWritten(
      [ol(1, li(p(text("a")))), lettered, ol(1, li(p(text("c"))))],
      `1. a\n\n1) b\n${attrsMarker({ type: "a" })}\n\n1. c\n`,
    )
  })

  test("a bullet list with attributes among lists with none", () => {
    const marked = { ...ul(li(p(text("b")))), attrs: { custom: 1 } }
    expectWritten(
      [ul(li(p(text("a")))), marked, p(text("x")), ul(li(p(text("c"))))],
      `- a\n\n* b\n${attrsMarker({ custom: 1 })}\n\nx\n\n- c\n`,
    )
  })

  test("a code block's attributes besides its language", () => {
    const themed = { ...codeBlock("ts", "x"), attrs: { language: "ts", theme: "dark" } }
    expectWritten(
      [codeBlock(null, "a"), themed],
      `\`\`\`\na\n\`\`\`\n\n\`\`\`ts\nx\n\`\`\`\n${attrsMarker({ theme: "dark" })}\n`,
    )
  })

  test("an image's attributes belong to it: a marker unless they are the editor's", () => {
    const sized = plainImage({ src: "https://e.com/a.png", alt: "a", width: 640, height: 480 })
    const written = markdownOf(sized)
    expect(written).toStartWith("![a](https://e.com/a.png)\n<!-- substack-attrs:v1 ")
    expect(written.split("\n")).toHaveLength(3)
    expect(roundTrips(doc(sized))).toBe(true)
    expect(markdownOf(plainImage({ src: "https://e.com/a.png", alt: "a" }))).toBe("![a](https://e.com/a.png)\n")
  })

  test("an equation's id is in a marker", () => {
    expectWritten([latex("x^2", "id-1")], `$$\nx^2\n$$\n${attrsMarker({ id: "id-1" })}\n`)
  })

  test("a block with the attributes its type shares needs no marker, and the marker is not a kept node", () => {
    const result = documentToMarkdown(doc(p(text("a")), aligned("right", text("b")), p(text("c"))))
    expect(result.markdown).toBe(`a\n\nb\n${attrsMarker({ textAlign: "right" })}\n\nc\n`)
    expect(result.kept).toEqual([])
  })

  test("a marker follows its block inside a quote and an item, with the container's prefix", () => {
    expectWritten(
      [
        p(text("x")),
        quote(p(text("a")), aligned("center", text("b"))),
        p(text("y")),
        ul(li(aligned("right", text("c")))),
      ],
      `x\n\n> a\n>\n> b\n> ${attrsMarker({ textAlign: "center" })}\n\ny\n\n- c\n  ${attrsMarker({ textAlign: "right" })}\n`,
    )
  })

  test("a paragraph with no attributes where the others have them cannot be given back by a marker: it is a node marker", () => {
    const bare = paragraphWith(undefined, "b")
    expectWritten([p(text("a")), bare, p(text("c"))], `a\n\n${nodeMarker(bare)}\n\nc\n`)
  })

  test("a paragraph with attributes where the others have none is written with a marker for all of them", () => {
    expectWritten(
      [paragraphWith(undefined, "a"), paragraphWith({ textAlign: "center" }, "b"), paragraphWith(undefined, "c")],
      `a\n\nb\n${attrsMarker({ textAlign: "center" })}\n\nc\n`,
    )
  })

  test("a paragraph with empty attributes where the others have none is a marker of no attributes", () => {
    expectWritten(
      [paragraphWith(undefined, "a"), paragraphWith({}, "b"), paragraphWith(undefined, "c")],
      `a\n\nb\n${attrsMarker({})}\n\nc\n`,
    )
  })

  test("a heading that has only its level, where headings share no other attribute, needs no marker", () => {
    const bare = (level: number): DocNode => ({ type: "heading", attrs: { level }, content: [text("t")] })
    expectWritten([bare(1), bare(2)], "# t\n\n## t\n")
  })
})
