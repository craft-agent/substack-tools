import { ToolError } from "../errors"
import { hasOnlyKeys } from "./attributes"
import { BLOCK_SEPARATOR, LINE_BREAK } from "./lines"
import { walkNodes, type DocNode } from "./node"
import { sharedAttributes } from "./shape"
import { blockReadsBack, documentReadsBack } from "./self-check"
import { writeSiblings } from "./write-blocks"
import { markerBlock, type Written, type WriteContext } from "./written"

/** The keys a document's root may have for its blocks to say all of it. */
const ROOT_KEYS: readonly string[] = ["type", "content"]

/** The types of the nodes whose numbers only the whole document can check: the reader numbers them by where they stand. */
const FOOTNOTE_TYPES: ReadonlySet<string> = new Set(["footnote", "footnoteAnchor"])

/** What `documentToMarkdown` returns. */
export type ToMarkdown = {
  /** The whole body: `blocks` joined by one blank line, with a final line break; "" for an empty document. */
  markdown: string
  /** The Markdown of each top-level block, in order (a caller cuts a long body between them). */
  blocks: string[]
  /** The nodes carried whole in node markers, in document order. */
  kept: DocNode[]
}

/** The error of a document that no Markdown can rebuild. The document is never echoed. */
function unexpectedDocument(): ToolError {
  return new ToolError("upstream_error", "The draft's body cannot be written as Markdown.", {
    details: { reason: "unexpected_document" },
  })
}

/**
 * The body `blocks` make: joined by one blank line, with a final line break;
 * "" when there are none. A caller that keeps only the leading blocks of a long
 * body joins them with this, so what it gives is still a body.
 */
export function joinBlocks(blocks: readonly string[]): string {
  return blocks.length === 0 ? "" : `${blocks.join(BLOCK_SEPARATOR)}${LINE_BREAK}`
}

/** The top-level blocks as `ToMarkdown`. */
function assemble(blocks: readonly Written[]): ToMarkdown {
  const texts = blocks.map((block) => block.text)
  return { markdown: joinBlocks(texts), blocks: texts, kept: blocks.flatMap((block) => block.kept) }
}

/** The top-level blocks `content`, every one carried whole in a node marker: the last resort, which reads back whatever they are. */
export function writeAsMarkers(content: readonly DocNode[]): ToMarkdown {
  return assemble(content.map(markerBlock))
}

/**
 * The top-level blocks written, each read back alone to see that it gives its
 * node; one that does not is carried whole in a node marker. A footnote, and a
 * block with an anchor in it, cannot be read back alone: the whole document's
 * check decides for them.
 */
function writeTopLevel(content: readonly DocNode[], ctx: WriteContext): Written[] {
  return writeSiblings(content, ctx).map((written, index) => {
    const node = content[index]!
    if (written.checked || node.type === "footnote" || written.anchors.length > 0) return written
    return blockReadsBack(written.text, node, [], ctx.shape) ? written : markerBlock(node)
  })
}

/**
 * `document` as Markdown that reads back as `document`, whatever the document:
 * `markdownToDocument(markdown, { like: document })` gives it again, and the
 * nodes it reads from markers are `kept`. What Markdown cannot say, or says in
 * a way that does not read back, is carried whole in a node marker. The check
 * is made with the reader itself: each text block, each top-level block and
 * the whole document is read back, and if the footnotes are what keeps the
 * whole from reading back they are carried in markers, then every block is.
 * Pure: `document` is not changed.
 */
export function documentToMarkdown(document: DocNode): ToMarkdown {
  if (document.type !== "doc" || !hasOnlyKeys(document, ROOT_KEYS)) throw unexpectedDocument()
  const content = document.content ?? []
  if (content.length === 0) return { markdown: "", blocks: [], kept: [] }
  const shape = sharedAttributes(document)
  const hasFootnotes = [...walkNodes(document)].some((node) => FOOTNOTE_TYPES.has(node.type))
  for (const carryFootnotes of hasFootnotes ? [false, true] : [false]) {
    const result = assemble(writeTopLevel(content, { shape, carryFootnotes }))
    if (documentReadsBack(result.markdown, document, result.kept, shape)) return result
  }
  const markers = writeAsMarkers(content)
  if (documentReadsBack(markers.markdown, document, markers.kept, shape)) return markers
  throw unexpectedDocument()
}
