import { blockAttributes, BLOCK_KEYS, fitsNodeShape, hasOnlyKeys, PLAIN_TEXT_KEYS } from "./attributes"
import { backtickFence } from "./escape"
import { delimiterAfter, isTight, orderedStart } from "./list-layout"
import { BLOCK_SEPARATOR, LINE_BREAK, prefixLines, quoteLines } from "./lines"
import type { DocNode } from "./node"
import { CONTAINER_NODES } from "./parser"
import { writeImage } from "./write-image"
import { isFootnoteNumber } from "./write-inline"
import { writeTextBlock } from "./write-text-block"
import { joinWritten, markerAfter, markerBlock, type Written, type WriteContext, type WrittenList } from "./written"

/** The indentation of the lines of a footnote after its first. */
const FOOTNOTE_INDENT = "    "

/** The fewest colons a container's fences have. */
const MIN_FENCE_COLONS = 3

/** The fewest backticks a code block's fences have. */
const MIN_FENCE_TICKS = 3

/** A line that could close a container: colons and nothing else. */
const CLOSING_FENCE = /^ {0,3}(:{3,})[ \t]*$/

/** The container name each container node is written with: the inverse of what the parser reads. */
const CONTAINER_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(CONTAINER_NODES).map(([name, type]) => [type, name]),
)

/** What a block has written before its attributes: its Markdown and what it carries. */
type Body = Omit<Written, "checked">

/** `body` with the marker of the attributes of `node` its shape does not give, on the line after it; `undefined` when no marker can give them. */
function withAttributes(node: DocNode, ctx: WriteContext, body: Body, markable = true): Written | undefined {
  const attributes = blockAttributes(node, ctx.shape, markable)
  if (attributes === undefined) return undefined
  return { ...body, text: body.text + markerAfter(attributes), checked: false }
}

/** The blocks of `nodes`, each written, a list that follows a list of its kind with the other delimiter. */
export function writeSiblings(nodes: readonly DocNode[], ctx: WriteContext): Written[] {
  const written: Written[] = []
  let previous: WrittenList | undefined
  for (const node of nodes) {
    const block = writeBlock(node, ctx, previous)
    written.push(block)
    previous = block.list
  }
  return written
}

/** The blocks of `nodes` written and joined by blank lines. */
function writeBlocks(nodes: readonly DocNode[], ctx: WriteContext): Written {
  return joinWritten(writeSiblings(nodes, ctx), BLOCK_SEPARATOR)
}

/** The Markdown of the blocks of a list item `node`, or `undefined` when it is not an item of the shape's attributes with something in it. */
function writeItem(node: DocNode, ctx: WriteContext): Written[] | undefined {
  const { content } = node
  const isItem = node.type === "list_item" && hasOnlyKeys(node, BLOCK_KEYS) && fitsNodeShape(node, ctx.shape)
  return isItem && content !== undefined && content.length > 0 ? writeSiblings(content, ctx) : undefined
}

/** A bullet or ordered list. */
function writeList(node: DocNode, ctx: WriteContext, previous: WrittenList | undefined): Written | undefined {
  const items = node.content
  if (items === undefined) return undefined
  const ordered = node.type === "ordered_list"
  const start = ordered ? orderedStart(node, items.length) : 1
  if (start === undefined) return undefined
  const delimiter = delimiterAfter(node.type, previous)
  const separator = isTight(items) ? LINE_BREAK : BLOCK_SEPARATOR
  const written: Written[] = []
  for (const [index, item] of items.entries()) {
    const blocks = writeItem(item, ctx)
    if (blocks === undefined) return undefined
    const marker = ordered ? `${start + index}${delimiter} ` : `${delimiter} `
    const body = joinWritten(blocks, separator)
    written.push({ ...body, text: prefixLines(body.text, marker, " ".repeat(marker.length)) })
  }
  return withAttributes(node, ctx, { ...joinWritten(written, separator), list: { kind: node.type, delimiter } })
}

/** A blockquote; an empty one is a lone `>`. */
function writeQuote(node: DocNode, ctx: WriteContext): Written | undefined {
  const body = writeBlocks(node.content ?? [], ctx)
  return withAttributes(node, ctx, { ...body, text: node.content === undefined ? ">" : quoteLines(body.text) })
}

/** The one text of a code block's content, `""` when it has none, or `undefined` when the content is more than one text with no marks. */
function codeOf(node: DocNode, ctx: WriteContext): string | undefined {
  const [only, ...others] = node.content ?? []
  if (only === undefined) return ""
  const plain = only.type === "text" && hasOnlyKeys(only, PLAIN_TEXT_KEYS) && fitsNodeShape(only, ctx.shape)
  return plain && others.length === 0 && typeof only.text === "string" && only.text !== "" ? only.text : undefined
}

/** Whether `language` is one the info string of a fence can hold and give back. */
function isInfoString(language: unknown): language is string {
  return typeof language === "string" && language !== "" && language === language.trim() && !/[`\n\r]/.test(language)
}

/** A fenced code block. */
function writeCode(node: DocNode, ctx: WriteContext): Written | undefined {
  const language = node.attrs?.language
  const code = codeOf(node, ctx)
  if (code === undefined || node.attrs === undefined || !Object.hasOwn(node.attrs, "language")) return undefined
  if (language !== null && !isInfoString(language)) return undefined
  const fence = backtickFence(code, MIN_FENCE_TICKS)
  const text = `${fence}${language ?? ""}\n${code === "" ? "" : `${code}\n`}${fence}`
  return withAttributes(node, ctx, { text, kept: [], anchors: [] })
}

/** A block of LaTeX between `$$` lines. */
function writeMath(node: DocNode, ctx: WriteContext): Written | undefined {
  const expression = node.attrs?.persistentExpression
  if (typeof expression !== "string" || node.content !== undefined) return undefined
  return withAttributes(node, ctx, { text: `$$\n${expression}\n$$`, kept: [], anchors: [] })
}

/** The colons of the fences of a container around `inner`: one more than the longest line of colons inside it, so nothing inside closes it early. */
function fenceFor(inner: string): string {
  const longest = inner
    .split(LINE_BREAK)
    .reduce((most, line) => Math.max(most, CLOSING_FENCE.exec(line)?.[1]?.length ?? 0), 0)
  return ":".repeat(Math.max(MIN_FENCE_COLONS, longest + 1))
}

/** A pullquote or a callout between two fences. */
function writeContainer(node: DocNode, ctx: WriteContext): Written | undefined {
  if (node.content === undefined) return undefined
  const body = writeBlocks(node.content, ctx)
  const fence = fenceFor(body.text)
  return withAttributes(node, ctx, { ...body, text: `${fence} ${CONTAINER_NAMES[node.type]}\n${body.text}\n${fence}` })
}

/** A footnote's definition, which no marker can follow. */
function writeFootnote(node: DocNode, ctx: WriteContext): Written | undefined {
  const number = node.attrs?.number
  if (ctx.carryFootnotes || node.content === undefined || !isFootnoteNumber(number)) return undefined
  const body = writeBlocks(node.content, ctx)
  const text = prefixLines(body.text, `[^${number}]: `, FOOTNOTE_INDENT)
  return withAttributes(node, ctx, { ...body, text }, false)
}

/** The Markdown `node` has, or `undefined` when it has none; `previous` is the list written right before it. */
function writeForm(node: DocNode, ctx: WriteContext, previous: WrittenList | undefined): Written | undefined {
  if (node.content !== undefined && node.content.length === 0) return undefined
  if (node.type === "paragraph" || node.type === "heading") return writeTextBlock(node, ctx)
  if (node.type === "captionedImage") return writeImage(node, ctx)
  if (!hasOnlyKeys(node, BLOCK_KEYS)) return undefined
  switch (node.type) {
    case "bullet_list":
    case "ordered_list":
      return writeList(node, ctx, previous)
    case "blockquote":
      return writeQuote(node, ctx)
    case "horizontal_rule":
      return node.content === undefined ? withAttributes(node, ctx, { text: "---", kept: [], anchors: [] }) : undefined
    case "code_block":
      return writeCode(node, ctx)
    case "latex_block":
      return writeMath(node, ctx)
    case "pullquote":
    case "calloutBlock":
      return writeContainer(node, ctx)
    case "footnote":
      return writeFootnote(node, ctx)
    default:
      return undefined
  }
}

/** The block `node` as Markdown, or as a node marker when it has no form there. */
export function writeBlock(node: DocNode, ctx: WriteContext, previous?: WrittenList): Written {
  return writeForm(node, ctx, previous) ?? markerBlock(node)
}
