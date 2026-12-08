import { describe, expect, test } from "bun:test"
import { codeBlock, doc, em, h, hr, li, ol, p, quote, text, ul } from "./builders.testing"
import { blocksOf, convert } from "./from-markdown.testing"

describe("markdownToDocument blocks", () => {
  test("an empty text is an empty document", () => {
    expect(convert("").document).toEqual({ type: "doc" })
    expect(convert("\n\n").document).toEqual({ type: "doc" })
  })

  test("paragraphs and headings, ATX and Setext", () => {
    expect(convert("# One\n\n### Three ###\n\nSetext one\n===\n\nSetext two\n---\n\nplain").document).toEqual(
      doc(h(1, text("One")), h(3, text("Three")), h(1, text("Setext one")), h(2, text("Setext two")), p(text("plain"))),
    )
  })

  test("a horizontal rule and a blockquote of two blocks", () => {
    expect(blocksOf("***\n\n> a\n>\n> b")).toEqual([hr(), quote(p(text("a")), p(text("b")))])
  })

  test("a bullet list", () => {
    expect(blocksOf("- a\n- b")).toEqual([ul(li(p(text("a"))), li(p(text("b"))))])
  })

  test("tight and loose lists build the same thing", () => {
    expect(blocksOf("- a\n- b")).toEqual(blocksOf("- a\n\n- b\n"))
    expect(blocksOf("1. a\n2. b")).toEqual(blocksOf("1. a\n\n2. b\n"))
  })

  test("an ordered list counts from its first number", () => {
    expect(blocksOf("3. a\n4. b")).toEqual([ol(3, li(p(text("a"))), li(p(text("b"))))])
    expect(blocksOf("1. a")).toEqual([ol(1, li(p(text("a"))))])
    expect(blocksOf("0. a")).toEqual([ol(0, li(p(text("a"))))])
  })

  test("a bullet list in an ordered one, and the reverse", () => {
    expect(blocksOf("1. a\n   - b\n   - c\n2. d")).toEqual([
      ol(1, li(p(text("a")), ul(li(p(text("b"))), li(p(text("c"))))), li(p(text("d")))),
    ])
    expect(blocksOf("- a\n  1. b\n  2. c")).toEqual([ul(li(p(text("a")), ol(1, li(p(text("b"))), li(p(text("c"))))))])
  })

  test("an item with two paragraphs", () => {
    expect(blocksOf("- one\n\n  two")).toEqual([ul(li(p(text("one")), p(text("two"))))])
  })

  test("a list in a blockquote", () => {
    expect(blocksOf("> intro\n>\n> - a\n> - b")).toEqual([
      quote(p(text("intro")), ul(li(p(text("a"))), li(p(text("b"))))),
    ])
  })

  test("an empty item has no content", () => {
    expect(blocksOf("-\n- a")).toEqual([ul(li(), li(p(text("a"))))])
  })

  test("a fence with a language keeps the whole info string", () => {
    expect(blocksOf("```typescript\nconst a = 1\n```")).toEqual([codeBlock("typescript", "const a = 1")])
    expect(blocksOf("```ts  title=a.ts \nx\n```")).toEqual([codeBlock("ts  title=a.ts", "x")])
  })

  test("code without a language has none", () => {
    expect(blocksOf("```\nx\n```")).toEqual([codeBlock(null, "x")])
    expect(blocksOf("    indented\n    more")).toEqual([codeBlock(null, "indented\nmore")])
  })

  test("code holds backtick runs and blank lines", () => {
    expect(blocksOf("````\na\n\n```\nb\n````")).toEqual([codeBlock(null, "a\n\n```\nb")])
  })

  test("a trailing blank line in code is kept, and only one line break is removed", () => {
    expect(blocksOf("```\na\n\n```")).toEqual([codeBlock(null, "a\n")])
    expect(blocksOf("```\n\n\n```")).toEqual([codeBlock(null, "\n")])
  })

  test("empty code has no content", () => {
    expect(blocksOf("```\n```")).toEqual([codeBlock(null, "")])
    expect(blocksOf("```js\n```")).toEqual([codeBlock("js", "")])
  })

  test("a paragraph of two lines is one paragraph", () => {
    expect(blocksOf("one\ntwo")).toEqual([p(text("one two"))])
  })

  test("a block takes its marks from the Markdown", () => {
    expect(blocksOf("## *a* b")).toEqual([h(2, text("a", em()), text(" b"))])
  })
})
