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
import { sameJson } from "./canonical"
import { markdownToDocument } from "./from-markdown"
import type { DocMark, DocNode } from "./node"
import { documentToMarkdown } from "./to-markdown"

/** The Markdown of the document of `blocks`. */
export const markdownOf = (...blocks: DocNode[]): string => documentToMarkdown(doc(...blocks)).markdown

/** Whether the Markdown of `document` reads back as `document`, and the nodes the reader takes from markers are the ones written in them. */
export function roundTrips(document: DocNode): boolean {
  const written = documentToMarkdown(document)
  const read = markdownToDocument(written.markdown, { like: document })
  return sameJson(read.document, document) && sameJson(read.kept, written.kept)
}

/** A pseudo-random source: the same seed always gives the same numbers. */
export type Random = {
  /** The next number, from 0 up to but not including 1. */
  next(): number
  /** A whole number from 0 up to but not including `limit`. */
  int(limit: number): number
  /** One of `items`. */
  pick<T>(items: readonly T[]): T
  /** `true` with the given probability. */
  chance(probability: number): boolean
}

/** The multipliers and shifts of the mulberry32 generator. */
const GOLDEN = 0x6d2b79f5
const SHIFT_A = 15
const SHIFT_B = 7
const SHIFT_C = 14
const UINT32 = 4294967296

/** A seeded generator (mulberry32); no `Math.random`. */
export function createRandom(seed: number): Random {
  let state = seed >>> 0
  const next = (): number => {
    state = (state + GOLDEN) >>> 0
    let mixed = Math.imul(state ^ (state >>> SHIFT_A), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> SHIFT_B), mixed | 61)
    return ((mixed ^ (mixed >>> SHIFT_C)) >>> 0) / UINT32
  }
  return {
    next,
    int: (limit) => Math.floor(next() * limit),
    pick: (items) => items[Math.floor(next() * items.length)]!,
    chance: (probability) => next() < probability,
  }
}

/** Words and fragments that Markdown's syntax, or its flanking rules, make awkward. */
const FRAGMENTS: readonly string[] = [
  "plain words",
  "two  spaces",
  "a.b",
  "x - y",
  "(note)",
  "wait!",
  "1.5",
  "a_b",
  "_",
  "*",
  "[x]",
  "<b>",
  "&amp;",
  "&",
  "$$",
  "#",
  "# h",
  "> q",
  "- d",
  "+ p",
  "1. n",
  "2) n",
  "~",
  "^",
  "\\",
  "`",
  "``",
  "!",
  "![a]",
  "---",
  "===",
  ":::",
  "```",
  "「重要」",
  "日本語。",
  "、",
  " lead",
  "trail ",
  "  ",
  "a\tb",
  "tab\t",
  "x",
  "&#35;",
  "[^1]",
  "http://a.b/c",
]

/** Link targets, some with characters a destination writes in a way of its own. */
const HREFS: readonly string[] = [
  "https://example.com/a",
  "https://example.com/a_(b)",
  "https://example.com/?q=1&r=2",
  "https://example.com/a(b",
  "mailto:a@example.com",
  "https://example.com/a b",
  "https://例え.jp/日本語?q=あ",
  "https://example.com/a\\b",
]

/** A mark the document has no Markdown form for. */
const UNKNOWN_MARK: DocMark = { type: "textStyle", attrs: { color: "#ff0000" } }

/** The nesting a generated block may have. */
const MAX_DEPTH = 3

/** The marks of a text, each of the editor's with a chance, in the order the editor keeps them. */
function marksFor(random: Random): DocMark[] {
  const marks: DocMark[] = []
  if (random.chance(0.2)) marks.push(link(random.pick(HREFS)))
  if (random.chance(0.2)) marks.push(em())
  if (random.chance(0.2)) marks.push(strong())
  if (random.chance(0.1)) marks.push(code())
  if (random.chance(0.1)) marks.push(strike())
  if (random.chance(0.08)) marks.push(sub())
  if (random.chance(0.08)) marks.push(sup())
  return marks
}

/** The text of a node, to tell texts with the same marks apart. */
const sameMarkKey = (node: DocNode): string => JSON.stringify(node.marks ?? [])

/** One text of fragments, with marks. */
function textFor(random: Random): DocNode {
  const fragments = Array.from({ length: 1 + random.int(3) }, () => random.pick(FRAGMENTS))
  return text(fragments.join(random.chance(0.5) ? " " : ""), ...marksFor(random))
}

/** The inline content of a paragraph: texts, hard breaks and, when `anchors` is given, anchors, with no two neighbouring texts alike. */
function inlineFor(random: Random, anchors?: { next: () => number }): DocNode[] {
  const content: DocNode[] = []
  for (let count = 1 + random.int(4); count > 0; count -= 1) {
    if (random.chance(0.15) && content.at(-1)?.type === "text") content.push(br())
    else if (anchors !== undefined && content.length > 0 && random.chance(0.15)) {
      content.push(footnoteAnchor(anchors.next()))
    } else if (random.chance(0.05)) content.push({ type: "mention", attrs: { id: random.int(100) } })
    const node = textFor(random)
    const previous = content.at(-1)
    if (previous?.type === "text" && sameMarkKey(previous) === sameMarkKey(node)) continue
    content.push(node)
  }
  return content
}

/** A block image with an alt text, a link and a caption by chance. */
function imageFor(random: Random): DocNode {
  return image({
    src: random.pick(["https://example.com/i.png", "https://example.com/i(1).png", "/tmp/写真 1.png"]),
    alt: random.pick([null, "", "alt text", "a [b] c", "x*y_z"]),
    href: random.chance(0.3) ? "https://example.com/where" : null,
    ...(random.chance(0.4) ? { caption: [text(random.pick(["A caption.", 'say "hi"', "a\\b"]))] } : {}),
  })
}

/** The blocks of a container, a quote or a list item. */
function blocksFor(random: Random, depth: number, anchors?: { next: () => number }): DocNode[] {
  return Array.from({ length: 1 + random.int(3) }, () => blockFor(random, depth, anchors))
}

/** A list of items, each one paragraph and, by chance, more. */
function listFor(random: Random, depth: number, anchors?: { next: () => number }): DocNode {
  const items = Array.from({ length: 1 + random.int(3) }, () =>
    li(p(...inlineFor(random, anchors)), ...(random.chance(0.4) ? blocksFor(random, depth + 1, anchors) : [])),
  )
  return random.chance(0.5) ? ul(...items) : ol(1 + random.int(12), ...items)
}

/** A block: mostly paragraphs, and at every depth the others. */
function blockFor(random: Random, depth: number, anchors?: { next: () => number }): DocNode {
  const nested = depth < MAX_DEPTH
  const choice = random.int(nested ? 20 : 14)
  if (choice < 7) return p(...inlineFor(random, anchors))
  if (choice === 7) return h(1 + random.int(6), ...inlineFor(random))
  if (choice === 8) return aligned(random.pick(["center", "right", "left"]), ...inlineFor(random, anchors))
  if (choice === 9)
    return codeBlock(random.pick([null, "ts", "c++"]), random.pick(["a\n\nb", "```\nx", "~~~", "x ", "::: a"]))
  if (choice === 10) return imageFor(random)
  if (choice === 11) return random.chance(0.5) ? hr() : latex(random.pick(["x^2", "a\\b"]), `id-${random.int(1000)}`)
  if (choice === 12) return random.chance(0.5) ? p() : { type: "paywall" }
  if (choice === 13) {
    return p(
      text(random.pick(FRAGMENTS), UNKNOWN_MARK),
      text(" and then"),
      ...(random.chance(0.5) ? [text("more", strong())] : []),
    )
  }
  if (choice < 16) return listFor(random, depth, anchors)
  if (choice < 18) return quote(...blocksFor(random, depth + 1, anchors))
  if (choice === 18) return pullquote(...blocksFor(random, depth + 1, anchors))
  return callout(...blocksFor(random, depth + 1, anchors))
}

/**
 * A document from `seed`: nested lists, quotes and containers, awkward text
 * with random marks, hard breaks, images, equations, nodes with no form, and
 * footnotes, mostly in order and at the end, otherwise not.
 */
export function generateDocument(seed: number): DocNode {
  const random = createRandom(seed)
  let count = 0
  const anchors = { next: () => (count += 1) }
  const blocks = Array.from({ length: 1 + random.int(6) }, () => blockFor(random, 0, anchors))
  const notes = Array.from({ length: count }, (_, index) => footnote(index + 1, p(text(`note ${index + 1}`))))
  if (random.chance(0.1)) notes.reverse()
  return doc(...blocks, ...notes)
}
