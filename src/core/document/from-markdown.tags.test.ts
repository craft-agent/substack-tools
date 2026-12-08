import { describe, expect, test } from "bun:test"
import { code, em, h, li, link, p, strike, strong, sub, sup, text, ul } from "./builders.testing"
import { blocksOf, convert } from "./from-markdown.testing"

describe("markdownToDocument tags", () => {
  test("each of the six tags makes its mark", () => {
    expect(blocksOf("<strong>a</strong> <em>b</em> <s>c</s> <code>d</code> <sub>e</sub> <sup>f</sup>")).toEqual([
      p(
        text("a", strong()),
        text(" "),
        text("b", em()),
        text(" "),
        text("c", strike()),
        text(" "),
        text("d", code()),
        text(" "),
        text("e", sub()),
        text(" "),
        text("f", sup()),
      ),
    ])
    expect(convert("<strong>a</strong>").unconverted).toEqual([])
  })

  test("a tag stands where delimiters fail", () => {
    expect(blocksOf("これは<strong>「重要」</strong>な点")).toEqual([
      p(text("これは"), text("「重要」", strong()), text("な点")),
    ])
    expect(blocksOf("<strong>bold </strong>[x](u)")).toEqual([p(text("bold ", strong()), text("x", link("u")))])
  })

  test("tags nest", () => {
    expect(blocksOf("<strong><em>x</em></strong>")).toEqual([p(text("x", em(), strong()))])
    expect(blocksOf("<em>a<strong>b</strong>c</em>")).toEqual([
      p(text("a", em()), text("b", em(), strong()), text("c", em())),
    ])
    expect(blocksOf("<em>a<em>b</em>c</em>")).toEqual([p(text("abc", em()))])
  })

  test("a tag counts once beside a delimiter of the same mark", () => {
    expect(blocksOf("<strong>**x**</strong>")).toEqual([p(text("x", strong()))])
  })

  test("tags mix with delimiters, and what they hold is Markdown", () => {
    expect(blocksOf("<strong>a *b* c</strong>")).toEqual([
      p(text("a ", strong()), text("b", em(), strong()), text(" c", strong())),
    ])
    expect(blocksOf("<code>a*b*</code>")).toEqual([p(text("a", code()), text("b", em(), code()))])
    expect(blocksOf("**a <em>b** c</em>")).toEqual([
      p(text("a ", strong()), text("b", em(), strong()), text(" c", em())),
    ])
    expect(blocksOf("<em>[a](u)</em>")).toEqual([p(text("a", link("u"), em()))])
  })

  test("tags work in a heading and in a list item", () => {
    expect(blocksOf("# <s>x</s>\n\n- <sup>y</sup>")).toEqual([h(1, text("x", strike())), ul(li(p(text("y", sup()))))])
  })

  test("a tag over a line break holds both lines", () => {
    expect(blocksOf("<em>a\nb</em>")).toEqual([p(text("a b", em()))])
  })

  test("an opening tag without its closing tag marks nothing and is listed", () => {
    const result = convert("a <strong>b")
    expect(result.document.content).toEqual([p(text("a b"))])
    expect(result.unconverted).toEqual([{ kind: "html", line: 1 }])
  })

  test("a closing tag without its opening tag marks nothing and is listed", () => {
    const result = convert("a</em> b")
    expect(result.document.content).toEqual([p(text("a b"))])
    expect(result.unconverted).toEqual([{ kind: "html", line: 1 }])
  })

  test("tags do not pair across blocks", () => {
    const result = convert("<em>a\n\nb</em>")
    expect(result.document.content).toEqual([p(text("a")), p(text("b"))])
    expect(result.unconverted).toEqual([
      { kind: "html", line: 1 },
      { kind: "html", line: 3 },
    ])
  })

  test("a closing tag pairs with the nearest opening tag of its name, and the tags between stay unpaired", () => {
    const result = convert("<em><strong>x</em> y</strong>")
    expect(result.document.content).toEqual([p(text("x", em()), text(" y"))])
    expect(result.unconverted).toEqual([
      { kind: "html", line: 1 },
      { kind: "html", line: 1 },
    ])
  })

  test("other tags and tags with attributes are dropped and listed", () => {
    const result = convert('<b>x</b> <strong class="y">z</strong> <STRONG>w</STRONG> <em >v</em>')
    expect(result.document.content).toEqual([p(text("x z w v"))])
    expect(result.unconverted).toHaveLength(8)
    expect(result.unconverted.every((item) => item.kind === "html" && item.line === 1)).toBe(true)
  })
})
