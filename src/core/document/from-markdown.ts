import { convertBlocks, type BlockContext } from "./blocks"
import { createFootnotes, type FootnoteDefinition } from "./footnotes"
import { createMakerFor, shapeOf } from "./make"
import type { Collected, FromMarkdown, FromMarkdownOptions, Unconverted } from "./markdown-result"
import { parseMarkdown, type ParsedMarkdown } from "./parser"
import type { Shape } from "./shape"
import { buildTree, type BlockNode } from "./token-tree"

export type { FromMarkdown, FromMarkdownOptions, LocalImage, Unconverted } from "./markdown-result"

/** The token type that opens the list of definitions `markdown-it-footnote` appends to the blocks. */
const FOOTNOTE_BLOCK = "footnote_block_open"

/** The token type that opens one definition in that list. */
const FOOTNOTE_OPEN = "footnote_open"

/** The footnote definitions of the block tree, by the id the plugin gave each. */
function readDefinitions(tree: readonly BlockNode[], parsed: ParsedMarkdown): Map<number, FootnoteDefinition> {
  const definitions = new Map<number, FootnoteDefinition>()
  for (const block of tree.filter((node) => node.token.type === FOOTNOTE_BLOCK)) {
    for (const note of block.children.filter((node) => node.token.type === FOOTNOTE_OPEN)) {
      const label = note.token.meta?.label
      definitions.set(Number(note.token.meta?.id), {
        blocks: note.children,
        line: typeof label === "string" ? (parsed.positions.lines.get(label) ?? null) : null,
      })
    }
  }
  return definitions
}

/** `unconverted` in source order; what has no line comes last, in the order it was found. */
function inSourceOrder(unconverted: readonly Unconverted[]): Unconverted[] {
  const rank = (item: Unconverted): number => item.line ?? Number.POSITIVE_INFINITY
  return [...unconverted].sort((a, b) => (rank(a) === rank(b) ? 0 : rank(a) < rank(b) ? -1 : 1))
}

/** `markdownToDocument` with the shape ready: each node built gets the attributes `shape` gives its type. */
export function markdownToDocumentShaped(markdown: string, shape: Shape): FromMarkdown {
  const maker = createMakerFor(shape)
  const parsed = parseMarkdown(markdown)
  const tree = buildTree(parsed.tokens)
  const collected: Collected = { kept: [], localImages: [], unconverted: [] }
  const footnotes = createFootnotes(readDefinitions(tree, parsed), maker)
  const context: BlockContext = {
    maker,
    collected,
    anchor: footnotes.anchor,
    followers: parsed.positions.followers,
  }
  const blocks = convertBlocks(
    tree.filter((node) => node.token.type !== FOOTNOTE_BLOCK),
    context,
    null,
  )
  // A footnote seen a second time reports nothing again: what it could not convert is in the Markdown once.
  const notes = footnotes.appendix((noteBlocks, line, again) =>
    convertBlocks(noteBlocks, again ? { ...context, collected: { ...collected, unconverted: [] } } : context, line),
  )
  for (const [label, id] of parsed.labels) {
    if (!footnotes.cited().has(id)) {
      collected.unconverted.push({
        kind: "footnote_without_reference",
        line: parsed.positions.lines.get(label) ?? null,
      })
    }
  }
  return {
    document: maker.node("doc", {}, [...blocks, ...notes]),
    kept: collected.kept,
    localImages: collected.localImages,
    unconverted: inSourceOrder(collected.unconverted),
  }
}

/**
 * Markdown as the document Substack's editor saves, with the nodes and the
 * attributes it cannot say read back from markers, what it could not convert
 * listed and the local images it names collected. Pure: the same Markdown and
 * `like` give the same result, and `like` is never changed.
 */
export function markdownToDocument(markdown: string, options: FromMarkdownOptions = {}): FromMarkdown {
  return markdownToDocumentShaped(markdown, shapeOf(options.like))
}
