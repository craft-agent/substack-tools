import { describe, expect, test } from "bun:test"
import {
  callout,
  codeBlock,
  doc,
  footnote,
  footnoteAnchor,
  h,
  hr,
  latex,
  li,
  ol,
  p,
  pullquote,
  quote,
  strong,
  text,
  ul,
} from "./builders.testing"
import { plainImage } from "./from-markdown.testing"
import { nodeMarker } from "./marker"
import { documentToMarkdown } from "./to-markdown"
import { markdownOf, roundTrips } from "./to-markdown.testing"
import type { DocNode } from "./node"

/** Checks `blocks` are written as `markdown`, and read back as they were. */
function expectWritten(blocks: DocNode[], markdown: string): void {
  expect(markdownOf(...blocks)).toBe(markdown)
  expect(roundTrips(doc(...blocks))).toBe(true)
}

describe("documentToMarkdown blocks", () => {
  test("a paragraph is its line, and blocks are joined by one blank line with a line break at the end", () => {
    expectWritten([p(text("one")), p(text("two"))], "one\n\ntwo\n")
  })

  test("blocks lists each top-level block, and joining them gives the body", () => {
    const result = documentToMarkdown(doc(h(1, text("T")), p(text("a")), hr()))
    expect(result.blocks).toEqual(["# T", "a", "---"])
    expect(`${result.blocks.join("\n\n")}\n`).toBe(result.markdown)
    expect(result.kept).toEqual([])
  })

  test("a heading is its level in #, a space and its line", () => {
    for (const level of [1, 2, 3, 4, 5, 6]) {
      expectWritten([h(level, text("Title"))], `${"#".repeat(level)} Title\n`)
    }
  })

  test("a heading of another level has no form: it is a node marker", () => {
    const seven = h(7, text("Title"))
    expectWritten([seven], `${nodeMarker(seven)}\n`)
  })

  test("a horizontal rule is three dashes", () => {
    expectWritten([p(text("a")), hr(), p(text("b"))], "a\n\n---\n\nb\n")
  })

  test("a blockquote prefixes every line, an empty one with a bare >", () => {
    expectWritten([quote(p(text("a")), p(text("b")))], "> a\n>\n> b\n")
    expectWritten([quote()], ">\n")
    expectWritten([quote(quote(p(text("deep"))))], "> > deep\n")
  })

  test("a code block has a fence one longer than any run of backticks in it, and its language", () => {
    expectWritten([codeBlock("ts", "const a = 1")], "```ts\nconst a = 1\n```\n")
    expectWritten([codeBlock(null, "x")], "```\nx\n```\n")
    expectWritten([codeBlock(null, "a\n```\nb")], "````\na\n```\nb\n````\n")
    expectWritten([codeBlock(null, "")], "```\n```\n")
    expectWritten([codeBlock(null, "a\n\n")], "```\na\n\n\n```\n")
  })

  test("a code block is written as it is, with nothing escaped", () => {
    expectWritten([codeBlock("c++", "a_b *c* <d> [e] \\ # - 1.")], "```c++\na_b *c* <d> [e] \\ # - 1.\n```\n")
  })

  test("a code block whose language the Markdown cannot hold, or whose content is not one plain text, is a node marker", () => {
    const backtick = codeBlock("a`b", "x")
    const padded = codeBlock(" ts", "x")
    const marked = { ...codeBlock(null, "x"), content: [text("x", strong())] }
    const two = { ...codeBlock(null, "x"), content: [text("a"), text("b")] }
    expectWritten([backtick], `${nodeMarker(backtick)}\n`)
    expectWritten([padded], `${nodeMarker(padded)}\n`)
    expectWritten([marked], `${nodeMarker(marked)}\n`)
    expectWritten([two], `${nodeMarker(two)}\n`)
  })

  test("an equation is $$, the expression and $$ on lines of their own, with its id in a marker", () => {
    const equation = latex("e^{i\\pi} + 1 = 0", "id-1")
    expect(markdownOf(equation)).toContain("$$\ne^{i\\pi} + 1 = 0\n$$\n<!-- substack-attrs:v1 ")
    expect(roundTrips(doc(equation))).toBe(true)
  })

  test("a pullquote and a callout are fenced by colons", () => {
    expectWritten([pullquote(p(text("pull")))], "::: pullquote\npull\n:::\n")
    expectWritten([callout(p(text("a")), p(text("b")))], "::: callout\na\n\nb\n:::\n")
  })

  test("a container inside another has fewer colons than the one around it", () => {
    expectWritten([pullquote(p(text("a")), callout(p(text("b"))))], ":::: pullquote\na\n\n::: callout\nb\n:::\n::::\n")
    expectWritten(
      [pullquote(callout(pullquote(p(text("x")))))],
      "::::: pullquote\n:::: callout\n::: pullquote\nx\n:::\n::::\n:::::\n",
    )
  })

  test("a block that stands in a container keeps the container's fence apart from a line of colons in its text", () => {
    expectWritten([callout(codeBlock(null, "a\n:::\nb"))], ":::: callout\n```\na\n:::\nb\n```\n::::\n")
  })
})

describe("documentToMarkdown images", () => {
  const source = "https://example.com/a.png"

  test("an image is ![alt](src), with its caption as the title", () => {
    expectWritten([plainImage({ src: source, alt: "A picture" })], `![A picture](${source})\n`)
    expectWritten(
      [plainImage({ src: source, alt: "A picture", caption: [text("The caption.")] })],
      `![A picture](${source} "The caption.")\n`,
    )
  })

  test("a null alt is written empty and reads back as null", () => {
    expectWritten([plainImage({ src: source, alt: null })], `![](${source})\n`)
  })

  test("an image with a link around it is written inside the link", () => {
    expectWritten(
      [plainImage({ src: source, alt: "a", href: "https://example.com/where" })],
      `[![a](${source})](https://example.com/where)\n`,
    )
  })

  test("the alt is escaped as text, the caption as a title, the source as a destination", () => {
    expectWritten(
      [plainImage({ src: "https://example.com/a(1).png", alt: "a [b] *c*", caption: [text('say "hi" \\')] })],
      '![a \\[b\\] \\*c\\*](https://example.com/a(1).png "say \\"hi\\" \\\\")\n',
    )
  })

  test("a caption with a mark is a node marker", () => {
    const marked = plainImage({ src: source, alt: "a", caption: [text("c", strong())] })
    expectWritten([marked], `${nodeMarker(marked)}\n`)
  })

  test("a captioned image with anything but an image and a caption of one text is a node marker", () => {
    const image = plainImage({ src: source, alt: "a", caption: [text("c")] })
    const [picture, caption] = image.content!
    const extra = { ...image, content: [picture!, caption!, { type: "image2", attrs: {} }] }
    const twice = { ...image, content: [picture!, caption!, caption!] }
    expectWritten([extra], `${nodeMarker(extra)}\n`)
    expectWritten([twice], `${nodeMarker(twice)}\n`)
  })
})

describe("documentToMarkdown footnotes", () => {
  test("an anchor is [^N] and a footnote is its definition at the end, its other blocks indented four spaces", () => {
    expectWritten(
      [p(text("A claim"), footnoteAnchor(1), text(" here.")), footnote(1, p(text("One.")), p(text("Two.")))],
      "A claim[^1] here.\n\n[^1]: One.\n\n    Two.\n",
    )
  })

  test("footnotes are numbered as the document does, whatever the numbers", () => {
    expectWritten(
      [
        p(text("a"), footnoteAnchor(1), text("b"), footnoteAnchor(2)),
        footnote(1, p(text("x"))),
        footnote(2, p(text("y"))),
      ],
      "a[^1]b[^2]\n\n[^1]: x\n\n[^2]: y\n",
    )
  })

  test("a list in a footnote is indented with it", () => {
    expectWritten(
      [p(text("a"), footnoteAnchor(1)), footnote(1, p(text("x")), ul(li(p(text("y")))))],
      "a[^1]\n\n[^1]: x\n\n    - y\n",
    )
  })
})

describe("documentToMarkdown lists inside other blocks", () => {
  test("a list in a quote and a quote in a list item", () => {
    expectWritten([quote(ul(li(p(text("a")))))], "> - a\n")
    expectWritten([ul(li(p(text("a")), quote(p(text("q")))))], "- a\n\n  > q\n")
  })

  test("a list in a container, and an ordered list's numbers", () => {
    expectWritten([callout(ol(3, li(p(text("a"))), li(p(text("b")))))], "::: callout\n3. a\n4. b\n:::\n")
  })
})
