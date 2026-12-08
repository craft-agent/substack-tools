import { fitsNodeShape, hasOnlyKeys } from "./attributes"
import { layOut } from "./inline-atoms"
import { renderLines } from "./inline-lines"
import { buildPieces, textRunOf, type GroupPiece, type Piece, type TextRun } from "./inline-pieces"
import { nodeMarker } from "./marker"
import type { DocNode } from "./node"
import type { Written, WriteContext } from "./written"

/** The keys a hard break or a footnote anchor may have for its Markdown to say all of it. */
const LEAF_KEYS: readonly string[] = ["type", "attrs"]

/** What writing the inline content of a block takes. */
export type InlineOptions = {
  ctx: WriteContext
  /** Whether every mark is written as its tag, not as a delimiter. */
  tags: boolean
  /** Whether the block is a heading, which is one line and cannot hold a hard break. */
  heading: boolean
}

/** The inline content of a block as Markdown. */
export type InlineWritten = Pick<Written, "text" | "kept" | "anchors"> & {
  /** Whether a mark is written as a delimiter, so that writing it as tags would give another line. */
  delimited: boolean
}

/** Whether `value` is a footnote number the label `[^N]` can write. */
export function isFootnoteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}

/** Whether the hard break `node`, the `index`th of `count` children, is one a backslash and a line break give back. */
function isWritableBreak(node: DocNode, index: number, count: number, options: InlineOptions): boolean {
  return !options.heading && index < count - 1 && hasOnlyKeys(node, LEAF_KEYS) && fitsNodeShape(node, options.ctx.shape)
}

/** The number of the footnote anchor `node` when it is one `[^N]` gives back. */
function writableAnchorNumber(node: DocNode, ctx: WriteContext): number | undefined {
  if (ctx.carryFootnotes || !hasOnlyKeys(node, LEAF_KEYS) || !fitsNodeShape(node, ctx.shape)) return undefined
  const number = node.attrs?.number
  return isFootnoteNumber(number) ? number : undefined
}

/**
 * The Markdown of the inline `content` of one paragraph or heading. A text,
 * hard break or anchor that has no form, and any other node, is carried whole
 * in an inline node marker.
 */
export function writeInline(content: readonly DocNode[], options: InlineOptions): InlineWritten {
  const groups: GroupPiece[] = []
  const pieces: Piece[] = []
  const kept: DocNode[] = []
  const anchors: number[] = []
  let run: TextRun[] = []
  const flush = (): void => {
    for (const piece of buildPieces(run, options.tags, groups)) pieces.push(piece)
    run = []
  }
  const push = (piece: Piece): void => {
    flush()
    pieces.push(piece)
  }
  const carry = (node: DocNode): void => {
    kept.push(node)
    push({ kind: "raw", text: nodeMarker(node) })
  }
  content.forEach((node, index) => {
    const anchor = node.type === "footnoteAnchor" ? writableAnchorNumber(node, options.ctx) : undefined
    if (node.type === "text") {
      const text = textRunOf(node, options.ctx.shape)
      if (text === undefined) carry(node)
      else run.push(text)
    } else if (node.type === "hard_break" && isWritableBreak(node, index, content.length, options)) {
      push({ kind: "break" })
    } else if (anchor !== undefined) {
      anchors.push(anchor)
      push({ kind: "raw", text: `[^${anchor}]` })
    } else carry(node)
  })
  flush()
  const text = renderLines(layOut(pieces, groups), options.heading)
  return { text, kept, anchors, delimited: groups.some((group) => group.mark.type !== "link" && !group.tag) }
}
