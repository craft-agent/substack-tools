import { ToolError } from "../errors"
import { sameJson } from "./canonical"
import { markdownToDocumentShaped } from "./from-markdown"
import { BLOCK_SEPARATOR } from "./lines"
import type { FromMarkdown } from "./markdown-result"
import type { DocNode } from "./node"
import type { Shape } from "./shape"

/** The text of the throwaway definition a footnote anchor needs to be read back alone. */
const THROWAWAY_NOTE = "x"

/** The Markdown read back, or `undefined` when the reader refuses it: a marker it cannot read, too many references. */
export function readBack(markdown: string, shape: Shape): FromMarkdown | undefined {
  try {
    return markdownToDocumentShaped(markdown, shape)
  } catch (error) {
    if (error instanceof ToolError) return undefined
    throw error
  }
}

/** `text` followed by a throwaway definition for each footnote number in `anchors`, so a reader sees each anchor as one. */
function withDefinitions(text: string, anchors: readonly number[]): string {
  const definitions = [...new Set(anchors)].map((number) => `[^${number}]: ${THROWAWAY_NOTE}`)
  return [text, ...definitions].join(BLOCK_SEPARATOR)
}

/** `node` with the number of each anchor in its content as the reader gives it: the order the anchor comes in, counting from 1. */
function renumbered(node: DocNode): DocNode {
  let ordinal = 0
  const content = (node.content ?? []).map((child) => {
    if (child.type !== "footnoteAnchor") return child
    ordinal += 1
    return { ...child, attrs: { ...child.attrs, number: ordinal } }
  })
  return { ...node, content }
}

/**
 * Whether `text`, the Markdown of the block `node` with its attributes
 * marker, read back alone gives `node` and nothing the reader had to list.
 * A block with anchors is read with a throwaway definition for each, and the
 * reader numbers the anchors by order, so the node is compared with its
 * anchors numbered the same way; whether the numbers are the document's own
 * is for the check of the whole document.
 */
export function blockReadsBack(text: string, node: DocNode, anchors: readonly number[], shape: Shape): boolean {
  const result = readBack(anchors.length === 0 ? text : withDefinitions(text, anchors), shape)
  if (result === undefined || result.unconverted.length > 0) return false
  const content = result.document.content ?? []
  if (anchors.length === 0) return sameJson(content, [node])
  return content.length > 0 && sameJson(content[0], renumbered(node))
}

/** Whether `markdown` read back gives `document`, and the nodes it reads from markers are `kept`. */
export function documentReadsBack(
  markdown: string,
  document: DocNode,
  kept: readonly DocNode[],
  shape: Shape,
): boolean {
  const result = readBack(markdown, shape)
  return result !== undefined && sameJson(result.document, document) && sameJson(result.kept, kept)
}
