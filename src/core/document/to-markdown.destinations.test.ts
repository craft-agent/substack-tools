import { describe, expect, test } from "bun:test"
import { doc, link, p, text } from "./builders.testing"
import { plainImage } from "./from-markdown.testing"
import { attrsMarker, nodeMarker } from "./marker"
import type { DocNode } from "./node"
import { restOf } from "./shape"
import { documentToMarkdown } from "./to-markdown"
import { markdownOf, roundTrips } from "./to-markdown.testing"

/** Checks the paragraph of one link to `href` is written as `markdown` and read back as it was. */
function expectLink(href: string, markdown: string): void {
  const paragraph = p(text("a", link(href)))
  expect(markdownOf(paragraph)).toBe(`${markdown}\n`)
  expect(roundTrips(doc(paragraph))).toBe(true)
}

describe("documentToMarkdown destinations", () => {
  test("a link to an address outside ASCII is Markdown, as written", () => {
    expectLink("https://例え.jp/日本語?q=あ#節", "[a](https://例え.jp/日本語?q=あ#節)")
  })

  test("a destination with a space is in angle brackets", () => {
    expectLink("https://example.com/a b", "[a](<https://example.com/a b>)")
  })

  test("parentheses stand bare when balanced and in angle brackets when not", () => {
    expectLink("https://example.com/a_(b)_c", "[a](https://example.com/a_(b)_c)")
    expectLink("https://example.com/a(b", "[a](<https://example.com/a(b>)")
    expectLink("https://example.com/a)b", "[a](<https://example.com/a)b>)")
  })

  test("a backslash, an angle bracket and a character reference are escaped in angle brackets", () => {
    expectLink("https://example.com/a\\b", "[a](<https://example.com/a\\\\b>)")
    expectLink("https://example.com/a>b<c", "[a](<https://example.com/a\\>b\\<c>)")
    expectLink("https://example.com/a&amp;b", "[a](<https://example.com/a\\&amp;b>)")
    expectLink("https://example.com/?a=1&b=2", "[a](https://example.com/?a=1&b=2)")
  })

  test("a percent escape is kept as it is, not decoded", () => {
    expectLink("https://example.com/a%20b", "[a](https://example.com/a%20b)")
  })

  test("a destination with a line break cannot be written: the paragraph is a marker", () => {
    const paragraph = p(text("a", link("https://example.com/a\nb")))
    expect(markdownOf(paragraph)).toBe(`${nodeMarker(paragraph)}\n`)
    expect(roundTrips(doc(paragraph))).toBe(true)
  })

  test("an image's source with a space or outside ASCII is Markdown too", () => {
    const image = (src: string): DocNode => plainImage({ src, alt: "a" })
    expect(markdownOf(image("/tmp/写真 1.png"))).toBe("![a](</tmp/写真 1.png>)\n")
    expect(markdownOf(image("https://例え.jp/写真.png"))).toBe("![a](https://例え.jp/写真.png)\n")
    expect(roundTrips(doc(image("/tmp/写真 1.png"), image("https://例え.jp/写真.png")))).toBe(true)
  })

  test("a link around an image takes the same destinations", () => {
    const image = plainImage({ src: "https://example.com/a b.png", alt: "a", href: "https://例え.jp/a b" })
    expect(markdownOf(image)).toBe("[![a](<https://example.com/a b.png>)](<https://例え.jp/a b>)\n")
    expect(roundTrips(doc(image))).toBe(true)
  })
})

describe("documentToMarkdown an image's empty alt", () => {
  const source = "https://example.com/a.png"

  test("an alt of the empty text is written empty, with alt in the attributes marker", () => {
    const image = plainImage({ src: source, alt: "" })
    const result = documentToMarkdown(doc(image))
    expect(result.markdown).toBe(`![](${source})\n${attrsMarker({ ...restOf("node", image.content![0]!), alt: "" })}\n`)
    expect(result.kept).toEqual([])
    expect(roundTrips(doc(image))).toBe(true)
  })

  test("an alt of null is written empty, with nothing about alt in a marker", () => {
    const image = plainImage({ src: source, alt: null })
    expect(markdownOf(image)).toBe(`![](${source})\n`)
    expect(roundTrips(doc(image))).toBe(true)
  })

  test("the empty alt shares the marker with the image's other attributes", () => {
    const image = plainImage({ src: source, alt: "", width: 640 })
    const marker = markdownOf(image).split("\n")[1]!
    expect(marker).toBe(attrsMarker({ ...restOf("node", image.content![0]!), alt: "" }))
    expect(roundTrips(doc(image))).toBe(true)
  })

  test("a caption, a link and a text alt are not affected", () => {
    expect(
      roundTrips(doc(plainImage({ src: source, alt: "", caption: [text("c")], href: "https://example.com/" }))),
    ).toBe(true)
    expect(markdownOf(plainImage({ src: source, alt: "x" }))).toBe(`![x](${source})\n`)
  })
})
