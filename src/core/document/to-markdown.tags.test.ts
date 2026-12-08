import { describe, expect, test } from "bun:test"
import { code, doc, em, link, p, strike, strong, sub, sup, text } from "./builders.testing"
import { markdownToDocument } from "./from-markdown"
import type { DocNode } from "./node"
import { EDITOR_SHAPE } from "./shape"
import { markdownOf, roundTrips } from "./to-markdown.testing"
import { writeInline } from "./write-inline"

/** Checks the paragraph of `inline` is written as `markdown` and read back as it was. */
function expectLine(inline: DocNode[], markdown: string): void {
  expect(markdownOf(p(...inline))).toBe(`${markdown}\n`)
  expect(roundTrips(doc(p(...inline)))).toBe(true)
}

describe("documentToMarkdown tags", () => {
  test("a mark whose text starts or ends with a space is a tag", () => {
    expectLine([text("bold ", strong()), text("then")], "<strong>bold </strong>then")
    expectLine([text("then"), text(" bold", em())], "then<em> bold</em>")
    expectLine([text(" struck ", strike())], "<s> struck </s>")
  })

  test("a mark that punctuation keeps from flanking is a tag", () => {
    expectLine([text("これは"), text("「重要」", strong()), text("です。")], "これは<strong>「重要」</strong>です。")
    expectLine([text("**x**", em()), text("な")], "<em>\\*\\*x\\*\\*</em>な")
    expectLine([text("Finished.", strong()), text("Next")], "<strong>Finished.</strong>Next")
    expectLine([text("a"), text("(b)", em()), text("c")], "a<em>(b)</em>c")
  })

  test("two marks whose delimiters would run together are tags", () => {
    expectLine([text("a", em()), text("b", strong())], "<em>a</em><strong>b</strong>")
    expectLine([text("a", strong()), text("b", em())], "<strong>a</strong><em>b</em>")
    expectLine([text("a", strike()), text("b", sub())], "<s>a</s><sub>b</sub>")
  })

  test("subscript and superscript are tags when they cannot be innermost or hold only text", () => {
    expectLine([text("a b", sub())], "<sub>a b</sub>")
    expectLine([text("a*b", sup())], "<sup>a\\*b</sup>")
    expectLine([text("x", code(), sub())], "<sub>`x`</sub>")
    expectLine([text("x", sub(), sup())], "<sub>^x^</sub>")
    expectLine([text("x", strong(), sub())], "**~x~**")
    expectLine([text("H", strong(), sub()), text("2O")], "<strong>~H~</strong>2O")
  })

  test("a delimiter stays where punctuation is on one side of it only, and flanking holds", () => {
    expectLine([text("x", em()), text("、")], "*x*、")
    expectLine([text("、"), text("x", em())], "、*x*")
    expectLine([text("a"), text("x", em()), text("b")], "a*x*b")
  })

  test("code with a line break is a tag; the line break cannot be written, so the paragraph is a marker", () => {
    const content = [text("a\nb", code())]
    const written = writeInline(content, {
      ctx: { shape: EDITOR_SHAPE, carryFootnotes: false },
      tags: false,
      heading: false,
    })
    expect(written.text).toBe("<code>a\nb</code>")
    expect(markdownOf(p(...content))).toStartWith("<!-- substack-node:v1 ")
    expect(roundTrips(doc(p(...content)))).toBe(true)
  })

  test("ordinary prose is written with delimiters", () => {
    expectLine([text("a "), text("bold", strong()), text(" word")], "a **bold** word")
    expectLine([text("("), text("x", strong()), text(")")], "(**x**)")
    expectLine([text("x", strong()), text(".")], "**x**.")
    expectLine([text("Note:", strong()), text(" next")], "**Note:** next")
    expectLine([text("x", strong()), text(", y")], "**x**, y")
    expectLine([text("un"), text("frigging", em()), text("believable")], "un*frigging*believable")
    expectLine([text("a "), text("b.", em()), text(" c")], "a *b.* c")
    expectLine([text('say "'), text("hi", strong()), text('"')], 'say "**hi**"')
  })

  test("a tag's text is escaped like any other, and is read back as the same mark", () => {
    const content = [text("a*b", strong()), text(" "), text("x_y ", em())]
    const written = writeInline(content, {
      ctx: { shape: EDITOR_SHAPE, carryFootnotes: false },
      tags: true,
      heading: false,
    })
    expect(written.text).toBe("<strong>a\\*b</strong> <em>x_y </em>")
    expect(markdownToDocument(written.text).document).toEqual(doc(p(...content)))
  })

  test("a link is never a tag: its text goes inside its brackets, whatever the marks", () => {
    expectLine([text("bold ", link("https://e.com/"), strong())], "[<strong>bold </strong>](https://e.com/)")
  })
})
