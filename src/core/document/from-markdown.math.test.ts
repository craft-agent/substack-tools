import { describe, expect, test } from "bun:test"
import { callout, codeBlock, h, li, p, pullquote, quote, text, ul } from "./builders.testing"
import { blocksOf, convert } from "./from-markdown.testing"
import type { DocNode } from "./node"

/** A LaTeX block of `expression`, as the Markdown says it: the editor's `id` is not there. */
const latexBlock = (expression: string): DocNode => ({
  type: "latex_block",
  attrs: { persistentExpression: expression },
})

describe("markdownToDocument math", () => {
  test("a block between two delimiter lines", () => {
    expect(blocksOf("$$\nx^2 + y^2\n$$")).toEqual([latexBlock("x^2 + y^2")])
  })

  test("a block over several lines keeps what is between them", () => {
    expect(blocksOf("$$\na &= b \\\\\n  c &= d\n$$")).toEqual([latexBlock("a &= b \\\\\n  c &= d")])
  })

  test("a blank line inside does not end the block", () => {
    expect(blocksOf("$$\na\n\nb\n$$\n\nafter")).toEqual([latexBlock("a\n\nb"), p(text("after"))])
  })

  test("delimiters and text on the same lines are in the block", () => {
    expect(blocksOf("$$ a\nb $$")).toEqual([latexBlock("a\nb")])
  })

  test("a block on one line", () => {
    expect(blocksOf("$$x$$")).toEqual([latexBlock("x")])
    expect(blocksOf("$$ e^{i\\pi} + 1 = 0 $$  ")).toEqual([latexBlock("e^{i\\pi} + 1 = 0")])
  })

  test("a block interrupts a paragraph, and the text after it starts a paragraph", () => {
    expect(blocksOf("before\n$$\nx\n$$\nafter")).toEqual([p(text("before")), latexBlock("x"), p(text("after"))])
    expect(blocksOf("before\n$$x$$")).toEqual([p(text("before")), latexBlock("x")])
  })

  test("a block in a quote and in a list item", () => {
    expect(blocksOf("> $$\n> x\n> $$")).toEqual([quote(latexBlock("x"))])
    expect(blocksOf("- $$\n  x\n  $$")).toEqual([ul(li(latexBlock("x")))])
  })

  test("a block does not run on past the item it opens in", () => {
    expect(blocksOf("- $$ a\n- b $$")).toEqual([ul(li(p(text("$$ a"))), li(p(text("b $$"))))])
  })

  test("dollar signs in a line stay text", () => {
    expect(blocksOf("$5 and $6")).toEqual([p(text("$5 and $6"))])
    expect(blocksOf("$a+b$")).toEqual([p(text("$a+b$"))])
    expect(blocksOf("cost $$ is high")).toEqual([p(text("cost $$ is high"))])
  })

  test("a delimiter with no closing one is text", () => {
    expect(blocksOf("$$\nx")).toEqual([p(text("$$ x"))])
    expect(blocksOf("a\n$$ b")).toEqual([p(text("a $$ b"))])
  })

  test("a delimiter indented four spaces is code", () => {
    expect(blocksOf("    $$x$$")).toEqual([codeBlock(null, "$$x$$")])
  })

  test("a heading and a block", () => {
    expect(blocksOf("# T\n$$x$$")).toEqual([h(1, text("T")), latexBlock("x")])
  })

  test("a text of unclosed delimiters is read at once", () => {
    const started = performance.now()
    const result = convert("$$ a\n".repeat(20_000))
    expect(result.document.content).toHaveLength(1)
    expect(performance.now() - started).toBeLessThan(5000)
  })
})

describe("markdownToDocument containers", () => {
  test("a pullquote", () => {
    expect(blocksOf(":::pullquote\nA line worth pulling out.\n:::")).toEqual([
      pullquote(p(text("A line worth pulling out."))),
    ])
  })

  test("a callout", () => {
    expect(blocksOf("::: callout\nA note.\n:::")).toEqual([callout(p(text("A note.")))])
  })

  test("an empty container holds one empty paragraph", () => {
    expect(blocksOf(":::pullquote\n:::")).toEqual([pullquote(p())])
    expect(blocksOf(":::callout\n:::")).toEqual([callout(p())])
  })

  test("a container holds blocks", () => {
    expect(blocksOf(":::callout\none\n\n- a\n- b\n\n> q\n:::")).toEqual([
      callout(p(text("one")), ul(li(p(text("a"))), li(p(text("b")))), quote(p(text("q")))),
    ])
  })

  test("containers nest when the outer fence is longer", () => {
    expect(blocksOf("::::callout\nouter\n\n:::pullquote\ninner\n:::\n::::")).toEqual([
      callout(p(text("outer")), pullquote(p(text("inner")))),
    ])
  })

  test("a container with another name is a paragraph", () => {
    expect(blocksOf(":::other\nx\n:::")).toEqual([p(text(":::other x :::"))])
  })
})
