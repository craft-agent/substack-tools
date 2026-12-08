import { describe, expect, test } from "bun:test"
import { br, footnote, footnoteAnchor, h, li, link, p, quote, strong, text, ul } from "./builders.testing"
import { blocksOf } from "./from-markdown.testing"

describe("markdownToDocument soft breaks", () => {
  test("a break between two Japanese lines joins them into one text", () => {
    expect(blocksOf("これは文章です。\n次の行です。")).toEqual([p(text("これは文章です。次の行です。"))])
    expect(blocksOf("漢字\nかな\nカナ")).toEqual([p(text("漢字かなカナ"))])
  })

  test("a break between CJK punctuation and a bracket joins", () => {
    expect(blocksOf("終わり。\n「次」")).toEqual([p(text("終わり。「次」"))])
    expect(blocksOf("全角！\n全角")).toEqual([p(text("全角！全角"))])
  })

  test("a break between ASCII lines is a space", () => {
    expect(blocksOf("one\ntwo")).toEqual([p(text("one two"))])
  })

  test("a break between Japanese and ASCII, either way, is a space", () => {
    expect(blocksOf("日本語\nabc")).toEqual([p(text("日本語 abc"))])
    expect(blocksOf("abc\n日本語")).toEqual([p(text("abc 日本語"))])
  })

  test("a break joins across a mark boundary, whatever its side", () => {
    expect(blocksOf("**漢字**\nかな")).toEqual([p(text("漢字", strong()), text("かな"))])
    expect(blocksOf("漢字\n**かな**")).toEqual([p(text("漢字"), text("かな", strong()))])
    expect(blocksOf("[漢字](u)\n[かな](v)")).toEqual([p(text("漢字", link("u")), text("かな", link("v")))])
  })

  test("a break joins across a tag, paired or not", () => {
    expect(blocksOf("漢字\n<strong>かな</strong>")).toEqual([p(text("漢字"), text("かな", strong()))])
    expect(blocksOf("<strong>漢字</strong>\nかな")).toEqual([p(text("漢字", strong()), text("かな"))])
    expect(blocksOf("漢字\n<strong>かな")).toEqual([p(text("漢字かな"))])
  })

  test("a break inside a mark joins into one node", () => {
    expect(blocksOf("**漢字\nかな**")).toEqual([p(text("漢字かな", strong()))])
  })

  test("a break next to a footnote anchor is a space", () => {
    expect(blocksOf("漢字[^1]\nかな\n\n[^1]: 注")).toEqual([
      p(text("漢字"), footnoteAnchor(1), text(" かな")),
      footnote(1, p(text("注"))),
    ])
    expect(blocksOf("漢字\n[^1]かな\n\n[^1]: 注")[0]).toEqual(p(text("漢字 "), footnoteAnchor(1), text("かな")))
  })

  test("a hard break is not changed", () => {
    expect(blocksOf("漢字\\\nかな")).toEqual([p(text("漢字"), br(), text("かな"))])
    expect(blocksOf("漢字  \nかな")).toEqual([p(text("漢字"), br(), text("かな"))])
  })

  test("a break next to an image's alt text, which is text, joins", () => {
    expect(blocksOf("漢字\n![かな](x.png) 続き")).toEqual([p(text("漢字かな 続き"))])
  })

  test("the same rule holds in a list item, a quote and a heading", () => {
    expect(blocksOf("- 一行目\n  二行目\n- one\n  two")).toEqual([
      ul(li(p(text("一行目二行目"))), li(p(text("one two")))),
    ])
    expect(blocksOf("> 一行目\n> 二行目")).toEqual([quote(p(text("一行目二行目")))])
    expect(blocksOf("一行目\n二行目\n===")).toEqual([h(1, text("一行目二行目"))])
  })
})
