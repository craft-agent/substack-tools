import {
  aligned,
  br,
  callout,
  code,
  codeBlock,
  doc,
  em,
  footnote,
  footnoteAnchor,
  h,
  hr,
  image,
  latex,
  li,
  link,
  ol,
  p,
  pullquote,
  quote,
  strike,
  strong,
  sub,
  sup,
  text,
  ul,
} from "./builders.testing"
import type { DocNode } from "./node"

/** Headings, each mark alone and in the editor's order, links, hard breaks and Japanese prose. */
export const prose: DocNode = doc(
  h(1, text("A made-up title")),
  h(2, text("Second level")),
  h(3, text("Third level 見出し")),
  p(text("Plain words in a plain line.")),
  p(text("bold", strong())),
  p(text("italic", em())),
  p(text("inline code", code())),
  p(text("struck out", strike())),
  p(text("lowered", sub())),
  p(text("raised", sup())),
  p(text("a link", link("https://example.com/one"))),
  p(text("both", em(), strong()), text(" then "), text("linked bold", link("https://example.com/two"), strong())),
  p(text("all three", link("https://example.com/three"), em(), strong())),
  p(text("bold code", strong(), code()), text(" and "), text("old code", code(), strike())),
  p(text("H", strong(), sub()), text("2O and x"), text("2", em(), sup())),
  p(
    text("Visit "),
    text("one", link("https://example.com/a")),
    text(" or "),
    text("two", link("https://example.com/b")),
  ),
  p(text("first line"), br(), text("second line"), br(), text("third line")),
  p(text("これは日本語の文章です。強調はありません。")),
)

/** Lists, quotes, rules and code blocks. */
export const lists: DocNode = doc(
  ul(li(p(text("one")), ul(li(p(text("nested one"))), li(p(text("nested two"))))), li(p(text("two")))),
  ol(1, li(p(text("first")), ol(1, li(p(text("inner first"))), li(p(text("inner second"))))), li(p(text("second")))),
  ol(3, li(p(text("third"))), li(p(text("fourth")))),
  ul(li(p(text("an item")), p(text("with two paragraphs")))),
  quote(p(text("A quoted line.")), p(text("Another quoted line."))),
  quote(p(text("Quoted list:")), ul(li(p(text("in the quote"))), li(p(text("still in the quote"))))),
  hr(),
  codeBlock("typescript", "const a = 1\n\nfunction f() {\n  return a\n}"),
  codeBlock(null, "before\n```\nafter"),
)

/** Images, footnotes, LaTeX, a pullquote and a callout. */
export const media: DocNode = doc(
  image({
    src: "https://example.com/images/one.png",
    alt: "A made-up picture",
    caption: [text("A plain caption.")],
  }),
  image({ src: "https://example.com/images/two.png", alt: null, href: "https://example.com/where" }),
  p(text("A claim"), footnoteAnchor(1), text(" with a note.")),
  latex("e^{i\\pi} + 1 = 0", "made-up-id-1"),
  pullquote(p(text("A line worth pulling out."))),
  callout(p(text("A callout with a note inside."))),
  footnote(1, p(text("The first paragraph of the note.")), p(text("The second paragraph."))),
)

/** Nodes with no Markdown form, and two blocks whose attributes need a marker. */
export const kept: DocNode = doc(
  { type: "button", attrs: { url: "https://example.com/subscribe", text: "Subscribe now", action: null, class: null } },
  {
    type: "subscribeWidget",
    attrs: { url: "https://example.com/subscribe", text: "Subscribe", language: "en" },
    content: [{ type: "ctaCaption", content: [text("Thanks for reading!")] }],
  },
  { type: "paywall" },
  {
    type: "collapsedContent",
    attrs: { expandLabel: "Show more", collapseLabel: "Show less" },
    content: [p(text("Hidden words."))],
  },
  p(),
  p(text("highlighted", { type: "highlight", attrs: { color: "#ffff00" } })),
  p(text("coloured", { type: "textStyle", attrs: { color: "#ff0000" } })),
  image({
    src: "https://example.com/images/three.png",
    alt: "Another made-up picture",
    caption: [text("See "), text("this page", link("https://example.com/caption"))],
  }),
  { type: "madeUpBlock", attrs: { flavour: "plain" }, content: [p(text("Inside an unknown block."))] },
  aligned("center", text("A centred paragraph.")),
  { ...h(2, text("A right-aligned heading")), attrs: { level: 2, textAlign: "right" } },
)

/** Text that Markdown's delimiters and block syntax get wrong. */
export const awkward: DocNode = doc(
  p(text("これは"), text("「重要」", strong()), text("です。")),
  p(text("Finished.", strong()), text("Next sentence.")),
  p(text("bold ", strong()), text("then a link", link("https://example.com/after"))),
  ul(li(p(text("first list")))),
  ul(li(p(text("second list, right after")))),
  p(text("# not a heading")),
  p(text("1. not a list")),
  p(text("- not a bullet")),
  p(text("> not a quote")),
  p(text("stars * and _ underscores [brackets] `ticks` \\ slash < angle $$ dollars")),
  p(text("<!-- substack-node:v1 e30 -->")),
)

/** Every fixture, by name. */
export const FIXTURES: Readonly<Record<string, DocNode>> = { prose, lists, media, kept, awkward }
