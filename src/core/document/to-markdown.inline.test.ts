import { describe, expect, test } from "bun:test"
import { br, code, doc, em, h, link, p, strike, strong, sub, sup, text } from "./builders.testing"
import type { DocNode } from "./node"
import { markdownOf, roundTrips } from "./to-markdown.testing"

/** Checks the paragraph of `inline` is written as `markdown` and read back as it was. */
function expectLine(inline: DocNode[], markdown: string): void {
  expect(markdownOf(p(...inline))).toBe(`${markdown}\n`)
  expect(roundTrips(doc(p(...inline)))).toBe(true)
}

describe("documentToMarkdown marks", () => {
  test("each mark with a form is its delimiter", () => {
    expectLine([text("a"), text("b", strong()), text("c")], "a**b**c")
    expectLine([text("a "), text("b", em()), text(" c")], "a *b* c")
    expectLine([text("a "), text("b", strike()), text(" c")], "a ~~b~~ c")
    expectLine([text("a"), text("b", sub()), text("c")], "a~b~c")
    expectLine([text("a"), text("b", sup()), text("c")], "a^b^c")
    expectLine([text("a "), text("b", code()), text(" c")], "a `b` c")
    expectLine([text("a "), text("b", link("https://example.com/")), text(" c")], "a [b](https://example.com/) c")
  })

  test("marks nest with the link outermost, then strikethrough, strong, em, and code innermost", () => {
    expectLine([text("x", link("https://e.com/"), em(), strong())], "[***x***](https://e.com/)")
    expectLine([text("x", strong(), code(), strike())], "~~**`x`**~~")
    expectLine([text("x", em(), strike())], "~~*x*~~")
    expectLine([text("x", strong(), code())], "**`x`**")
  })

  test("texts that share the same link are inside one pair of brackets", () => {
    expectLine(
      [
        text("one ", link("https://e.com/")),
        text("two", link("https://e.com/"), strong()),
        text(" three", link("https://e.com/")),
      ],
      "[one **two** three](https://e.com/)",
    )
  })

  test("two links to different places stay apart", () => {
    expectLine(
      [text("a", link("https://e.com/1")), text(" "), text("b", link("https://e.com/2"))],
      "[a](https://e.com/1) [b](https://e.com/2)",
    )
  })

  test("a link's destination is written bare, or in angle brackets when it needs them", () => {
    expectLine([text("a", link("https://e.com/a_(b)"))], "[a](https://e.com/a_(b))")
    expectLine([text("a", link("https://e.com/a(b"))], "[a](<https://e.com/a(b>)")
  })

  test("a mark that is a delimiter is the same when the text around it is awkward", () => {
    expectLine([text("1. "), text("x", strong())], "1\\. **x**")
  })

  test("code is not escaped, and its fence and padding follow its backticks", () => {
    expectLine([text("a*b_c[d]<e>", code())], "`a*b_c[d]<e>`")
    expectLine([text("a`b", code())], "``a`b``")
    expectLine([text("`", code())], "`` ` ``")
    expectLine([text(" a ", code())], "`  a  `")
  })

  test("subscript and superscript are delimiters only for text without a space or anything to escape", () => {
    expectLine([text("a"), text("2", sub()), text("b")], "a~2~b")
    expectLine([text("a"), text("a b", sub()), text("c")], "a<sub>a b</sub>c")
    expectLine([text("a"), text("a*b", sup()), text("c")], "a<sup>a\\*b</sup>c")
  })
})

describe("documentToMarkdown plain text", () => {
  test("ordinary prose is not escaped", () => {
    expectLine(
      [text("a.b x - y (note) wait! 1.5 a_b 50% $5 a=b a|b {c} +d")],
      "a.b x - y (note) wait! 1.5 a_b 50% $5 a=b a|b {c} +d",
    )
  })

  test("what a reader would take for syntax is escaped", () => {
    expectLine([text("a * b _ c [d] `e` \\ <f> ~g~ ^h^")], "a \\* b \\_ c \\[d\\] \\`e\\` \\\\ \\<f> \\~g\\~ \\^h\\^")
    expectLine([text("&amp; &#35; & ![x]")], "\\&amp; \\&#35; & \\!\\[x\\]")
  })

  test("the start of a line is escaped where it would open a block", () => {
    expectLine([text("# not a heading")], "\\# not a heading")
    expectLine([text("> not a quote")], "\\> not a quote")
    expectLine([text("- not a bullet")], "\\- not a bullet")
    expectLine([text("1. not a list")], "1\\. not a list")
    expectLine([text("---")], "\\---")
    expectLine([text("$$ x")], "\\$$ x")
    expectLine([text("::: callout")], "\\::: callout")
    expectLine([text("```ts")], "\\`\\`\\`ts")
  })

  test("a leading or trailing space of a line is an entity, as is a tab", () => {
    expectLine([text(" a ")], "&#32;a&#32;")
    expectLine([text("\ta\t")], "&#9;a&#9;")
    expectLine([text("  ")], "&#32;&#32;")
    expectLine([text("a  b")], "a  b")
  })

  test("an exclamation mark that ends a text and stands before a link is escaped", () => {
    expectLine([text("wow!"), text("x", link("https://e.com/"))], "wow\\![x](https://e.com/)")
  })

  test("a heading is a line: its closing hashes are escaped, its block syntax is not", () => {
    expect(markdownOf(h(2, text("foo #")))).toBe("## foo \\#\n")
    expect(markdownOf(h(1, text("#")))).toBe("# \\#\n")
    expect(markdownOf(h(1, text("# x")))).toBe("# # x\n")
    expect(markdownOf(h(1, text("C#")))).toBe("# C#\n")
    expect(roundTrips(doc(h(1, text("foo ##")), h(2, text("#"))))).toBe(true)
  })
})

describe("documentToMarkdown hard breaks", () => {
  test("a hard break is a backslash and a line break, and the next line is written as a line start", () => {
    expectLine([text("a"), br(), text("b")], "a\\\nb")
    expectLine([text("a"), br(), text("- b"), br(), text("1. c")], "a\\\n\\- b\\\n1\\. c")
    expectLine([text("a"), br(), text("==="), br(), text("--")], "a\\\n\\===\\\n\\--")
  })

  test("a space before a hard break stays as it is, and one after it is an entity, since the reader strips it", () => {
    expectLine([text("a "), br(), text(" b")], "a \\\n&#32;b")
    expectLine([text("a  "), br(), text("b"), br(), text("c ")], "a  \\\nb\\\nc&#32;")
    expectLine([text("\ta\t"), br(), text("b")], "&#9;a\t\\\nb")
  })

  test("a space that ends the block is an entity, even when the line has a hard break above it", () => {
    expectLine([text("a"), br(), text("b ")], "a\\\nb&#32;")
  })

  test("a hard break that ends the block is an inline node marker, as is any in a heading", () => {
    const written = markdownOf(p(text("a"), br()))
    expect(written).toStartWith("a<!-- substack-node:v1 ")
    expect(roundTrips(doc(p(text("a"), br())))).toBe(true)
    expect(markdownOf(h(1, text("a"), br(), text("b")))).toMatch(/^# a<!-- substack-node:v1 [\w-]+ -->b\n$/)
    expect(roundTrips(doc(h(1, text("a"), br(), text("b"))))).toBe(true)
  })
})
