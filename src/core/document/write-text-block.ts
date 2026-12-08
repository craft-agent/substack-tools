import { blockAttributes, BLOCK_KEYS, hasOnlyKeys } from "./attributes"
import type { DocNode } from "./node"
import { blockReadsBack } from "./self-check"
import { writeInline, type InlineWritten } from "./write-inline"
import { markerAfter, type Written, type WriteContext } from "./written"

/** The shallowest and deepest heading the Markdown has. */
const MIN_LEVEL = 1
const MAX_LEVEL = 6

/** How many times a block is written to read back: with delimiters where they are certain to work, then with every mark as a tag. */
const WRITE_ATTEMPTS = 2

/** The `#`s that open a heading of `level`, or `undefined` when its `level` is not one of the Markdown's. */
function headingOpening(node: DocNode): string | undefined {
  const level = node.attrs?.level
  if (typeof level !== "number" || !Number.isInteger(level) || level < MIN_LEVEL || level > MAX_LEVEL) return undefined
  return "#".repeat(level)
}

/** The line a block's own Markdown, `text`, gets after it for its attributes: a marker, or nothing. */
function attributesLine(node: DocNode, ctx: WriteContext): string | undefined {
  const attributes = blockAttributes(node, ctx.shape, true)
  return attributes === undefined ? undefined : markerAfter(attributes)
}

/** The Markdown of the paragraph or heading `node` around the inline `inline`. */
function blockText(node: DocNode, inline: InlineWritten, opening: string | undefined): string {
  if (opening === undefined) return inline.text
  return inline.text === "" ? opening : `${opening} ${inline.text}`
}

/**
 * The Markdown of the paragraph or heading `node`, read back alone to see
 * that it gives `node`: written with delimiters where they are certain to work
 * and tags elsewhere, then, if that does not read back, with every mark as a
 * tag. `undefined` when neither does, or the block has no Markdown form: an
 * empty paragraph, a heading of another level, attributes no marker can give.
 */
export function writeTextBlock(node: DocNode, ctx: WriteContext): Written | undefined {
  const content = node.content
  if (content === undefined || content.length === 0 || !hasOnlyKeys(node, BLOCK_KEYS)) return undefined
  const heading = node.type === "heading"
  const opening = heading ? headingOpening(node) : undefined
  const attributes = attributesLine(node, ctx)
  if (attributes === undefined || (heading && opening === undefined)) return undefined
  let inline = writeInline(content, { ctx, tags: false, heading })
  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
    const text = blockText(node, inline, opening) + attributes
    if (blockReadsBack(text, node, inline.anchors, ctx.shape)) {
      return { text, kept: inline.kept, anchors: inline.anchors, checked: true }
    }
    // Tags instead of delimiters change nothing for a block that has no delimiter.
    if (!inline.delimited) return undefined
    inline = writeInline(content, { ctx, tags: true, heading })
  }
  return undefined
}
