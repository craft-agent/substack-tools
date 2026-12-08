import { describe, expect, test } from "bun:test"
import { br, code, em, link, p, strike, strong, sub, sup, text } from "./builders.testing"
import { blocksOf, convert } from "./from-markdown.testing"

describe("markdownToDocument marks", () => {
  test("each mark", () => {
    expect(blocksOf("**a** *b* ~~c~~ ~d~ ^e^ `f` [g](u)")).toEqual([
      p(
        text("a", strong()),
        text(" "),
        text("b", em()),
        text(" "),
        text("c", strike()),
        text(" "),
        text("d", sub()),
        text(" "),
        text("e", sup()),
        text(" "),
        text("f", code()),
        text(" "),
        text("g", link("u")),
      ),
    ])
  })

  test("marks come out in the editor's order whatever their nesting", () => {
    expect(blocksOf("***x***")).toEqual([p(text("x", em(), strong()))])
    expect(blocksOf("**_x_**")).toEqual([p(text("x", em(), strong()))])
    expect(blocksOf("_**x**_")).toEqual([p(text("x", em(), strong()))])
    expect(blocksOf("[**x**](u)")).toEqual([p(text("x", link("u"), strong()))])
    expect(blocksOf("**[x](u)**")).toEqual([p(text("x", link("u"), strong()))])
    expect(blocksOf("**`x`**")).toEqual([p(text("x", strong(), code()))])
    expect(blocksOf("`x`")).toEqual([p(text("x", code()))])
    expect(blocksOf("~~**x**~~")).toEqual([p(text("x", strong(), strike()))])
    expect(blocksOf("**~x~**")).toEqual([p(text("x", strong(), sub()))])
  })

  test("what a subscript or superscript holds is text, not Markdown", () => {
    expect(blocksOf("^**x**^")).toEqual([p(text("**x**", sup()))])
  })

  test("a mark applied twice counts once", () => {
    expect(blocksOf("**a __b__ c**")).toEqual([p(text("a b c", strong()))])
    expect(blocksOf("*a _b_ c*")).toEqual([p(text("a b c", em()))])
  })

  test("adjacent text with the same marks is one node", () => {
    expect(blocksOf("a **b***c*\\*d")).toEqual([p(text("a "), text("b", strong()), text("c", em()), text("*d"))])
    expect(blocksOf("a &amp; b \\# c")).toEqual([p(text("a & b # c"))])
  })

  test("a soft break is a space, with the marks in force", () => {
    expect(blocksOf("a\nb")).toEqual([p(text("a b"))])
    expect(blocksOf("**a\nb**")).toEqual([p(text("a b", strong()))])
  })

  test("a hard break, with a backslash or two spaces", () => {
    expect(blocksOf("a\\\nb")).toEqual([p(text("a"), br(), text("b"))])
    expect(blocksOf("a  \nb")).toEqual([p(text("a"), br(), text("b"))])
  })

  test("a link keeps its destination, and its title is listed", () => {
    const result = convert("[a](https://example.com/x \"T\")\n\n\n[b](u 'S')")
    expect(result.document.content).toEqual([p(text("a", link("https://example.com/x"))), p(text("b", link("u")))])
    expect(result.unconverted).toEqual([
      { kind: "link_title", line: 1 },
      { kind: "link_title", line: 4 },
    ])
  })

  test("an autolink is a link", () => {
    expect(blocksOf("<https://example.com/a>")).toEqual([
      p(text("https://example.com/a", link("https://example.com/a"))),
    ])
  })

  test("an image in a sentence is its alt text, listed", () => {
    const result = convert("see ![a *pic*](x.png) here **![b](y.png)**")
    expect(result.document.content).toEqual([p(text("see a pic here "), text("b", strong()))])
    expect(result.unconverted).toEqual([
      { kind: "image_in_text", line: 1 },
      { kind: "image_in_text", line: 1 },
    ])
    expect(blocksOf("see ![](x.png) here")).toEqual([p(text("see  here"))])
  })

  test("an escaped text keeps its characters", () => {
    expect(blocksOf("\\# not a heading \\* \\[x\\]")).toEqual([p(text("# not a heading * [x]"))])
  })
})
