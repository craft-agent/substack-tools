import { describe, expect, test } from "bun:test"
import { br, doc, em, footnoteAnchor, h, li, p, strong, text, ul } from "./builders.testing"
import { kept as keptFixture } from "./fixtures.testing"
import { markdownToDocument } from "./from-markdown"
import { nodeMarker } from "./marker"
import type { DocNode } from "./node"
import { documentToMarkdown } from "./to-markdown"
import { markdownOf, roundTrips } from "./to-markdown.testing"

/** A text that has a mark the document has no Markdown form for. */
const coloured = (words: string): DocNode => text(words, { type: "textStyle", attrs: { color: "#ff0000" } })

describe("documentToMarkdown nodes with no form", () => {
  test("each unknown block of the kept fixture is carried whole in a node marker, on a line of its own", () => {
    for (const node of (keptFixture.content ?? []).slice(0, 4)) {
      const result = documentToMarkdown(doc(p(text("a")), node, p(text("b"))))
      expect(result.markdown).toBe(`a\n\n${nodeMarker(node)}\n\nb\n`)
      expect(result.kept).toEqual([node])
      expect(roundTrips(doc(p(text("a")), node, p(text("b"))))).toBe(true)
    }
  })

  test("an unknown block with blocks inside is one marker, and what is inside is not kept on its own", () => {
    const unknown: DocNode = { type: "madeUp", attrs: { x: 1 }, content: [p(text("inside")), { type: "paywall" }] }
    const result = documentToMarkdown(doc(unknown))
    expect(result.kept).toEqual([unknown])
    expect(result.markdown).toBe(`${nodeMarker(unknown)}\n`)
  })

  test("an empty paragraph is a node marker", () => {
    const empty = p()
    const result = documentToMarkdown(doc(p(text("a")), empty, p(text("b"))))
    expect(result.markdown).toBe(`a\n\n${nodeMarker(empty)}\n\nb\n`)
    expect(result.kept).toEqual([empty])
  })

  test("a text with an unknown mark is an inline marker in an otherwise readable line", () => {
    const marked = coloured("red")
    const result = documentToMarkdown(doc(p(text("a "), marked, text(" b", strong()))))
    expect(result.markdown).toBe(`a ${nodeMarker(marked)}<strong> b</strong>\n`)
    expect(result.kept).toEqual([marked])
    expect(roundTrips(doc(p(text("a "), marked, text(" b", strong()))))).toBe(true)
  })

  test("an unknown inline node is an inline marker, and the nodes are kept in document order with the blocks", () => {
    const mention: DocNode = { type: "mention", attrs: { id: 3 } }
    const marked = coloured("red")
    const paywall: DocNode = { type: "paywall" }
    const result = documentToMarkdown(doc(p(text("a "), mention), paywall, p(text("b "), marked, text(" c "), mention)))
    expect(result.kept).toEqual([mention, paywall, marked, mention])
    expect(result.markdown).toBe(
      `a ${nodeMarker(mention)}\n\n${nodeMarker(paywall)}\n\nb ${nodeMarker(marked)} c ${nodeMarker(mention)}\n`,
    )
  })

  test("a paragraph may start with an inline marker when text follows it on the line", () => {
    const red = coloured("red")
    const paragraph = p(red, text(" b"))
    const document = doc(paragraph)
    const result = documentToMarkdown(document)
    expect(result.markdown).toBe(`${nodeMarker(red)} b\n`)
    expect(result.kept).toEqual([red])
    expect(roundTrips(document)).toBe(true)
  })

  test("so may a paragraph start with a marked text before a mark, a link or a hard break", () => {
    const red = coloured("red")
    const bold = text("b", strong())
    expect(markdownOf(p(red, bold))).toBe(`${nodeMarker(red)}**b**\n`)
    expect(markdownOf(p(red, br(), text("c")))).toBe(`${nodeMarker(red)}\\\nc\n`)
    expect(markdownOf(p(text("a"), br(), red, text(" c")))).toBe(`a\\\n${nodeMarker(red)} c\n`)
    expect(roundTrips(doc(p(red, bold), p(red, br(), text("c")), p(text("a"), br(), red, text(" c"))))).toBe(true)
  })

  test("a paragraph that is only an inline marker, or has a line that is, would read as a block: the paragraph is the marker", () => {
    for (const paragraph of [p(coloured("red")), p(text("a"), br(), coloured("red"))]) {
      const result = documentToMarkdown(doc(paragraph))
      expect(result.markdown).toBe(`${nodeMarker(paragraph)}\n`)
      expect(result.kept).toEqual([paragraph])
    }
  })

  test("the kept fixture's paragraphs that are only a marked text are still carried whole", () => {
    expect(documentToMarkdown(keptFixture).kept).toContainEqual(keptFixture.content![5]!)
    expect(documentToMarkdown(keptFixture).kept).toContainEqual(keptFixture.content![6]!)
  })

  test("a text whose marks are out of the editor's order, doubled or unknown in attributes is an inline marker", () => {
    const wrongOrder = text("b", strong(), em())
    const doubled = text("c", strong(), strong())
    const extra = { ...text("d"), attrs: { x: 1 } }
    const unknownKey = { ...text("e"), x: 1 }
    const empty = text("")
    const result = documentToMarkdown(
      doc(p(text("a "), wrongOrder, text(" "), doubled, text(" "), extra, text(" "), unknownKey, text(" "), empty)),
    )
    expect(result.kept).toEqual([wrongOrder, doubled, extra, unknownKey, empty])
    expect(
      roundTrips(
        doc(p(text("a "), wrongOrder, text(" "), doubled, text(" "), extra, text(" "), unknownKey, text(" "), empty)),
      ),
    ).toBe(true)
  })

  test("a link mark with other attributes than the document's links have is an inline marker", () => {
    const plain = {
      type: "link",
      attrs: { href: "https://e.com/a", target: "_blank", rel: "noopener noreferrer nofollow", class: null },
    }
    const odd = { type: "link", attrs: { href: "https://e.com/b", target: "_self", rel: "x", class: "y" } }
    const document = doc(p(text("a", plain), text(" "), text("b", plain), text(" "), text("c", odd)))
    expect(documentToMarkdown(document).kept).toEqual([text("c", odd)])
    expect(roundTrips(document)).toBe(true)
  })

  test("an anchor with no number the reader can give back is an inline marker", () => {
    const odd = { type: "footnoteAnchor", attrs: { number: "x y" } }
    const result = documentToMarkdown(doc(p(text("a"), odd, text("b"))))
    expect(result.kept).toEqual([odd])
    expect(result.markdown).toBe(`a${nodeMarker(odd)}b\n`)
  })

  test("a heading with an unknown inline node keeps the marker in its line", () => {
    const mention: DocNode = { type: "mention" }
    expect(markdownOf(h(2, text("a "), mention))).toBe(`## a ${nodeMarker(mention)}\n`)
  })

  test("a node that is not a document block, in a list item or at the top, is a marker", () => {
    const stray = text("loose")
    const anchor = footnoteAnchor(1)
    expect(markdownOf(stray)).toBe(`${nodeMarker(stray)}\n`)
    expect(markdownOf(anchor)).toBe(`${nodeMarker(anchor)}\n`)
    expect(roundTrips(doc(ul(li(p(text("a")), stray))))).toBe(true)
  })

  test("what the reader reads from the Markdown's markers is what was kept", () => {
    const result = documentToMarkdown(keptFixture)
    expect(markdownToDocument(result.markdown, { like: keptFixture }).kept).toEqual(result.kept)
  })
})
