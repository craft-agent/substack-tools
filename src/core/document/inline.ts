import type { Token } from "markdown-it"
import { joinsWithoutSpace } from "./breaks"
import { altOf } from "./images"
import { orderMarks, sameMarks, type Maker } from "./make"
import type { Collected } from "./markdown-result"
import { readMarker } from "./marker"
import { misplacedMarker } from "./misplaced"
import type { DocMark, DocNode } from "./node"

/** What converting a block's inline content needs. */
export type InlineContext = {
  maker: Maker
  collected: Collected
  /** The anchor of a footnote reference found on a line; `undefined` when the reference is plain text. */
  anchor: (token: Token, line: number | null) => DocNode | undefined
}

/** The mark each pair of `<tag>` and `</tag>` makes. */
const TAG_MARKS: Readonly<Record<string, string>> = {
  strong: "strong",
  em: "em",
  s: "strikethrough",
  code: "code",
  sub: "subscript",
  sup: "superscript",
}

/** An HTML token that is exactly one of the tags, lowercase and without attributes: whether it closes, and its name. */
const TAG_PATTERN = /^<(\/?)(strong|em|s|code|sub|sup)>$/

/** The mark type of each markdown-it delimiter, by the name its `_open` and `_close` tokens share. */
const DELIMITER_MARKS: Readonly<Record<string, string>> = {
  strong: "strong",
  em: "em",
  s: "strikethrough",
  sub: "subscript",
  sup: "superscript",
  link: "link",
}

/** The suffix of a token type that opens a span. */
const OPEN_SUFFIX = "_open"

/** The suffix of a token type that closes a span. */
const CLOSE_SUFFIX = "_close"

/** A mark in force, and the delimiter or tag that put it there. */
type Frame = { key: string; mark: DocMark }

/** The tags of one inline content that pair: each opening tag's index to its closing tag's index, and back. */
type TagPairs = { closeOf: Map<number, number>; openOf: Map<number, number> }

/** The name of the tag `token` is, and whether it closes; `undefined` for any other token. */
function tagOf(token: Token): { name: string; closing: boolean } | undefined {
  if (token.type !== "html_inline") return undefined
  const found = TAG_PATTERN.exec(token.content)
  return found === null ? undefined : { name: found[2]!, closing: found[1] === "/" }
}

/**
 * Which tags of `children` pair. A closing tag pairs with the nearest open tag
 * of its name; the tags opened since stay unpaired, so tags are nested among
 * themselves. A closing tag with no open one stays unpaired.
 */
function pairTags(children: readonly Token[]): TagPairs {
  const pairs: TagPairs = { closeOf: new Map(), openOf: new Map() }
  const open: Array<{ index: number; name: string }> = []
  children.forEach((token, index) => {
    const tag = tagOf(token)
    if (tag === undefined) return
    if (!tag.closing) {
      open.push({ index, name: tag.name })
      return
    }
    for (let at = open.length - 1; at >= 0; at -= 1) {
      if (open[at]!.name !== tag.name) continue
      pairs.closeOf.set(open[at]!.index, index)
      pairs.openOf.set(index, open[at]!.index)
      open.length = at
      return
    }
  })
  return pairs
}

/** Removes the last frame `key` opened from `frames`. */
function closeFrame(frames: Frame[], key: string): void {
  for (let at = frames.length - 1; at >= 0; at -= 1) {
    if (frames[at]!.key !== key) continue
    frames.splice(at, 1)
    return
  }
}

/** The name `type` shares with its opposite when it is `<name>_open` or `<name>_close` of a span with a mark. */
function delimiterOf(type: string, suffix: string): string | undefined {
  if (!type.endsWith(suffix)) return undefined
  const name = type.slice(0, -suffix.length)
  return Object.hasOwn(DELIMITER_MARKS, name) ? name : undefined
}

/**
 * The text that the first token of `children` after index `from` that is not
 * a mark's opening or closing gives, or `undefined` when that token is not
 * text: a break, an anchor, HTML, or the end.
 */
function textAfter(children: readonly Token[], from: number): string | undefined {
  for (const token of children.slice(from + 1)) {
    if (tagOf(token) !== undefined) continue
    if (delimiterOf(token.type, OPEN_SUFFIX) !== undefined || delimiterOf(token.type, CLOSE_SUFFIX) !== undefined)
      continue
    const text = textOf(token)
    if (text === undefined || text !== "") return text
  }
  return undefined
}

/** The text `token` makes, or `undefined` when it makes none. */
function textOf(token: Token): string | undefined {
  if (token.type === "text" || token.type === "text_special" || token.type === "code_inline") return token.content
  return token.type === "image" ? altOf(token) : undefined
}

/**
 * The content of one block's inline tokens as nodes. Text takes the marks in
 * force, written in the editor's order; adjacent text with the same marks is
 * one node. A soft break is a space, or nothing between two wide characters.
 * What has no form in the document is listed on `line`.
 */
export function convertInline(children: readonly Token[], context: InlineContext, line: number | null): DocNode[] {
  const { maker, collected } = context
  const pairs = pairTags(children)
  const frames: Frame[] = []
  const content: DocNode[] = []
  let joinable: DocNode | undefined
  let lastText: string | undefined

  const listed = (kind: "html" | "image_in_text" | "link_title"): void => {
    collected.unconverted.push({ kind, line })
  }
  const push = (node: DocNode): void => {
    content.push(node)
    joinable = undefined
    lastText = undefined
  }
  const pushText = (value: string, extra?: DocMark): void => {
    if (value === "") return
    lastText = value
    const marks = orderMarks([...frames.map((frame) => frame.mark), ...(extra === undefined ? [] : [extra])])
    if (joinable !== undefined && sameMarks(joinable.marks, marks)) {
      joinable.text = (joinable.text ?? "") + value
      return
    }
    joinable = maker.text(value, marks)
    content.push(joinable)
  }
  const readHtml = (html: string): void => {
    const marker = readMarker(html)
    if (marker === undefined) listed("html")
    else if (marker.kind === "attrs") throw misplacedMarker()
    else {
      collected.kept.push(marker.node)
      push(marker.node)
    }
  }

  children.forEach((token, index) => {
    const tag = tagOf(token)
    const opened = delimiterOf(token.type, OPEN_SUFFIX)
    const closed = delimiterOf(token.type, CLOSE_SUFFIX)
    if (tag !== undefined) {
      const paired = tag.closing ? pairs.openOf.has(index) : pairs.closeOf.has(index)
      if (!paired) listed("html")
      else if (tag.closing) closeFrame(frames, `tag:${pairs.openOf.get(index)}`)
      else frames.push({ key: `tag:${index}`, mark: maker.mark(TAG_MARKS[tag.name]!) })
    } else if (opened !== undefined) {
      const mark = DELIMITER_MARKS[opened]!
      if (opened === "link") {
        if (token.attrGet("title") !== null) listed("link_title")
        frames.push({ key: opened, mark: maker.mark(mark, { href: String(token.attrGet("href") ?? "") }) })
      } else frames.push({ key: opened, mark: maker.mark(mark) })
    } else if (closed !== undefined) closeFrame(frames, closed)
    else if (token.type === "text" || token.type === "text_special") pushText(token.content)
    else if (token.type === "softbreak") pushText(joinsWithoutSpace(lastText, textAfter(children, index)) ? "" : " ")
    else if (token.type === "hardbreak") push(maker.node("hard_break"))
    else if (token.type === "code_inline") pushText(token.content, maker.mark("code"))
    else if (token.type === "html_inline") readHtml(token.content)
    else if (token.type === "image") {
      listed("image_in_text")
      pushText(altOf(token))
    } else if (token.type === "footnote_ref") {
      const anchor = context.anchor(token, line)
      if (anchor !== undefined) push(anchor)
      else pushText(`[^${String(token.meta?.label ?? "")}]`)
    } else if (token.nesting === 0) pushText(token.content)
  })
  return content
}
