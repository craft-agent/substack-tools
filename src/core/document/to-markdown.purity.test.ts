import { describe, expect, test } from "bun:test"
import { doc, em, footnote, footnoteAnchor, li, link, p, strong, text, ul } from "./builders.testing"
import { FIXTURES } from "./fixtures.testing"
import { documentToMarkdown } from "./to-markdown"
import { generateDocument, roundTrips } from "./to-markdown.testing"

/** How many paragraphs the size test converts. */
const PARAGRAPHS = 2000

/** The time, in milliseconds, converting them may take. */
const LIMIT_MS = 2000

/** The time, in milliseconds, a call takes to run `work`. */
function timed(work: () => void): number {
  const started = performance.now()
  work()
  return performance.now() - started
}

/** A paragraph of marks and awkward text, the `index`th. */
const paragraph = (index: number) =>
  p(
    text(`Paragraph ${index}: `),
    text("bold.", strong()),
    text("next", em()),
    text(" a link", link("https://example.com/")),
  )

describe("documentToMarkdown purity", () => {
  test("the same document gives the same result twice, whatever the document", () => {
    for (const document of [...Object.values(FIXTURES), generateDocument(1), generateDocument(2)]) {
      expect(documentToMarkdown(document)).toEqual(documentToMarkdown(document))
    }
  })

  test("the document is not changed", () => {
    for (const document of [...Object.values(FIXTURES), generateDocument(3), generateDocument(4)]) {
      const before = structuredClone(document)
      documentToMarkdown(document)
      expect(document).toEqual(before)
    }
  })

  test("the nodes it carries are the document's own, so a caller may keep them as they are", () => {
    const document = doc(p(text("a")), { type: "paywall" })
    expect(documentToMarkdown(document).kept[0]).toBe(document.content![1]!)
  })
})

describe("documentToMarkdown size", () => {
  test("a document of 2,000 paragraphs converts in well under two seconds", () => {
    const document = doc(...Array.from({ length: PARAGRAPHS }, (_, index) => paragraph(index)))
    expect(timed(() => documentToMarkdown(document))).toBeLessThan(LIMIT_MS)
    expect(roundTrips(document)).toBe(true)
  })

  test("so do 2,000 items of one list, and 2,000 footnotes", () => {
    const list = doc(ul(...Array.from({ length: PARAGRAPHS }, (_, index) => li(paragraph(index)))))
    expect(timed(() => documentToMarkdown(list))).toBeLessThan(LIMIT_MS)
    const notes = doc(
      ...Array.from({ length: 1000 }, (_, index) => p(text("a"), footnoteAnchor(index + 1))),
      ...Array.from({ length: 1000 }, (_, index) => footnote(index + 1, p(text("n")))),
    )
    expect(timed(() => documentToMarkdown(notes))).toBeLessThan(LIMIT_MS)
  })
})
