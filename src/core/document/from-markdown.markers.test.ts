import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { aligned, codeBlock, h, li, ol, p, quote, text, ul } from "./builders.testing"
import { convert, plainImage } from "./from-markdown.testing"
import { attrsMarker, nodeMarker } from "./marker"
import type { DocNode } from "./node"

const BUTTON: DocNode = { type: "button", attrs: { url: "https://example.com/subscribe", text: "Subscribe" } }
const PAYWALL: DocNode = { type: "paywall" }

/** The error `markdown` is refused with. */
function refusal(markdown: string): ToolError {
  try {
    convert(markdown)
  } catch (error) {
    if (error instanceof ToolError) return error
    throw error
  }
  throw new Error("expected a ToolError")
}

/** Checks `markdown` is refused as `invalid_argument` for `reason`. */
function expectRefused(markdown: string, reason: string): void {
  const error = refusal(markdown)
  expect(error.code).toBe("invalid_argument")
  expect(error.details).toEqual({ reason })
}

/** Checks `markdown` is refused for its marker's place. */
function expectMisplaced(markdown: string): void {
  expectRefused(markdown, "misplaced_marker")
}

describe("markdownToDocument node markers", () => {
  test("a node marker is the node, as a block, and is kept", () => {
    const result = convert(`a\n\n${nodeMarker(BUTTON)}\n\nb`)
    expect(result.document.content).toEqual([p(text("a")), BUTTON, p(text("b"))])
    expect(result.kept).toEqual([BUTTON])
    expect(result.kept[0]).toBe(result.document.content![1]!)
  })

  test("a node marker in a line is the node there, without the marks in force", () => {
    const result = convert(`**a ${nodeMarker(PAYWALL)} b**`)
    expect(result.document.content).toEqual([
      p(text("a ", { type: "strong" }), PAYWALL, text(" b", { type: "strong" })),
    ])
    expect(result.kept).toEqual([PAYWALL])
  })

  test("kept nodes come in document order, blocks and inline together", () => {
    const result = convert(`${nodeMarker(PAYWALL)}\n\nx ${nodeMarker(BUTTON)}\n\n> ${nodeMarker(PAYWALL)}`)
    expect(result.kept).toEqual([PAYWALL, BUTTON, PAYWALL])
  })

  test("a node marker in a quote and in a list item", () => {
    const result = convert(`> ${nodeMarker(PAYWALL)}\n\n- ${nodeMarker(BUTTON)}`)
    expect(result.document.content).toEqual([quote(PAYWALL), ul(li(BUTTON))])
  })
})

describe("markdownToDocument attributes markers", () => {
  test("a paragraph takes the attributes of the marker after it", () => {
    const result = convert(`text\n${attrsMarker({ textAlign: "center" })}`)
    expect(result.document.content).toEqual([aligned("center", text("text"))])
    expect(result.unconverted).toEqual([])
  })

  test("a heading's level is the Markdown's", () => {
    const result = convert(`## Title\n${attrsMarker({ level: 5, textAlign: "right" })}`)
    expect(result.document.content).toEqual([
      { type: "heading", attrs: { level: 2, textAlign: "right" }, content: [text("Title")] },
    ])
    expect(h(2, text("Title")).attrs).toEqual({ level: 2, textAlign: null })
  })

  test("an ordered list's numbers are the Markdown's", () => {
    const result = convert(`3. a\n\n${attrsMarker({ type: "a", start: 9 })}`)
    expect(result.document.content).toEqual([{ ...ol(3, li(p(text("a")))), attrs: { type: "a", start: 3, order: 3 } }])
  })

  test("a code block's language is the Markdown's", () => {
    const result = convert(`\`\`\`ts\nx\n\`\`\`\n${attrsMarker({ language: "js", theme: "dark" })}`)
    expect(result.document.content).toEqual([{ ...codeBlock("ts", "x"), attrs: { theme: "dark", language: "ts" } }])
  })

  test("a block image's attributes go to the image, and nothing of the shape is kept", () => {
    const result = convert(
      `![a](https://example.com/a.png)\n${attrsMarker({ width: 640, height: 480, bytes: 7, src: "other", alt: "other" })}`,
    )
    expect(result.document.content).toEqual([
      {
        type: "captionedImage",
        content: [
          {
            type: "image2",
            attrs: { width: 640, height: 480, bytes: 7, src: "https://example.com/a.png", alt: "a", href: null },
          },
        ],
      },
    ])
    expect(result.document.content![0]).not.toEqual(plainImage({ src: "https://example.com/a.png", alt: "a" }))
  })

  test("a local image's node is still the one collected", () => {
    const result = convert(`![a](/tmp/a.png)\n${attrsMarker({ width: 640 })}`)
    expect(result.localImages[0]!.image).toBe(result.document.content![0]!.content![0]!)
    expect(result.localImages[0]!.image.attrs).toEqual({ width: 640, src: "/tmp/a.png", alt: "a", href: null })
  })

  test("a marker after a block in a quote or a list item belongs to the block before it there", () => {
    const result = convert(
      `> a\n> ${attrsMarker({ textAlign: "center" })}\n\n- b\n  ${attrsMarker({ textAlign: "right" })}`,
    )
    expect(result.document.content).toEqual([quote(aligned("center", text("a"))), ul(li(aligned("right", text("b"))))])
  })

  test("a marker after a list belongs to the list", () => {
    const result = convert(`- a\n${attrsMarker({ custom: 1 })}`)
    expect(result.document.content).toEqual([{ ...ul(li(p(text("a")))), attrs: { custom: 1 } }])
  })
})

describe("markdownToDocument misplaced markers", () => {
  const marker = attrsMarker({ textAlign: "center" })

  test("a marker with no block before it", () => {
    expectMisplaced(marker)
    expectMisplaced(`${marker}\n\na`)
  })

  test("a marker that is the first in its parent", () => {
    expectMisplaced(`a\n\n> ${marker}`)
    expectMisplaced(`a\n\n- ${marker}`)
  })

  test("a marker after a node marker", () => {
    expectMisplaced(`${nodeMarker(PAYWALL)}\n${marker}`)
    expectMisplaced(`a\n\n${nodeMarker(PAYWALL)}\n\n${marker}`)
  })

  test("a marker after a footnote definition", () => {
    expectMisplaced(`a[^1]\n\n[^1]: note\n\n${marker}`)
  })

  test("a marker after a block that has one", () => {
    expectMisplaced(`a\n${marker}\n${marker}`)
  })

  test("a marker after something dropped", () => {
    expectMisplaced(`a\n\n<!-- a comment -->\n\n${marker}`)
  })

  test("a marker in a line", () => {
    expectMisplaced(`a ${marker}`)
  })

  test("a marker that cannot be read is refused as readMarker refuses it, in a block and in a line", () => {
    for (const markdown of ["<!-- substack-node:v1 !!! -->", "x <!-- substack-attrs:v1 e30x -->"]) {
      expectRefused(markdown, "unreadable_marker")
    }
  })

  test("the message never echoes the Markdown", () => {
    expect(refusal(`${marker}\n\nsecret words`).message).not.toContain("secret")
  })
})

describe("markdownToDocument HTML", () => {
  test("a comment that is no marker and other HTML are dropped and listed", () => {
    const result = convert("a\n\n<!-- note -->\n\n<div>x</div>\n\nb <span>c</span>")
    expect(result.document.content).toEqual([p(text("a")), p(text("b c"))])
    expect(result.unconverted).toEqual([
      { kind: "html", line: 3 },
      { kind: "html", line: 5 },
      { kind: "html", line: 7 },
      { kind: "html", line: 7 },
    ])
  })
})
