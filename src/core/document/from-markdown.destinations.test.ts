import { describe, expect, test } from "bun:test"
import { link, p, text } from "./builders.testing"
import { blocksOf, convert } from "./from-markdown.testing"

/** The href of the one link in the one paragraph `markdown` makes. */
function hrefOf(markdown: string): unknown {
  const marks = blocksOf(markdown)[0]!.content!.flatMap((node) => node.marks ?? [])
  return marks.find((mark) => mark.type === "link")?.attrs?.href
}

describe("markdownToDocument destinations", () => {
  test("a link's destination is what the Markdown says, not its percent-encoded form", () => {
    expect(hrefOf("[a](https://例え.jp/日本語?q=あ#節)")).toBe("https://例え.jp/日本語?q=あ#節")
    expect(hrefOf("[a](<https://example.com/a b>)")).toBe("https://example.com/a b")
    expect(hrefOf("[a](https://example.com/a%20b)")).toBe("https://example.com/a%20b")
    expect(hrefOf("[a](HTTPS://EXAMPLE.COM/A)")).toBe("HTTPS://EXAMPLE.COM/A")
  })

  test("parentheses stand bare when they are balanced", () => {
    expect(hrefOf("[a](https://example.com/a_(b)_c)")).toBe("https://example.com/a_(b)_c")
    expect(hrefOf("[a](<https://example.com/a(b>)")).toBe("https://example.com/a(b")
  })

  test("a backslash escape is unescaped, as CommonMark says, and nothing more", () => {
    expect(hrefOf("[a](https://example.com/a\\_b\\(c)")).toBe("https://example.com/a_b(c")
    expect(hrefOf("[a](<https://example.com/a\\\\b\\>c>)")).toBe("https://example.com/a\\b>c")
    expect(hrefOf("[a](<https://example.com/a&amp;b>)")).toBe("https://example.com/a&b")
  })

  test("a link that validateLink refuses is still text", () => {
    expect(blocksOf("[a](javascript:alert(1))")).toEqual([p(text("[a](javascript:alert(1))"))])
  })

  test("an autolink keeps working", () => {
    expect(blocksOf("<https://example.com/a?b=c>")).toEqual([
      p(text("https://example.com/a?b=c", link("https://example.com/a?b=c"))),
    ])
    expect(blocksOf("<foo@example.com>")).toEqual([p(text("foo@example.com", link("mailto:foo@example.com")))])
  })

  test("an image's source is as written too, and a local one's path is the decoded form", () => {
    const result = convert("![a](</tmp/写真 1.png>)\n\n![b](/tmp/pic%20one.png)\n\n![c](</tmp/pic one.png>)")
    expect(result.document.content!.map((block) => block.content![0]!.attrs!.src)).toEqual([
      "/tmp/写真 1.png",
      "/tmp/pic%20one.png",
      "/tmp/pic one.png",
    ])
    expect(result.localImages.map((local) => local.path)).toEqual([
      "/tmp/写真 1.png",
      "/tmp/pic one.png",
      "/tmp/pic one.png",
    ])
  })

  test("a remote image's source with a space or outside ASCII is read as written", () => {
    const result = convert("![a](<https://example.com/a b.png>)\n\n![b](https://例え.jp/写真.png)")
    expect(result.document.content!.map((block) => block.content![0]!.attrs!.src)).toEqual([
      "https://example.com/a b.png",
      "https://例え.jp/写真.png",
    ])
    expect(result.unconverted).toEqual([])
  })
})
