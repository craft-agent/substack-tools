import type { BlockAttributes } from "./attributes"
import { LINE_BREAK } from "./lines"
import { attrsMarker, nodeMarker } from "./marker"
import type { DocNode } from "./node"
import type { Shape } from "./shape"

/** What writing a document's Markdown needs besides the node. */
export type WriteContext = {
  /** What the document's nodes and marks share; the reader of the Markdown builds a node with these. */
  shape: Shape
  /** Whether footnote anchors and footnotes are carried whole in node markers, for a document whose footnotes cannot be read back as Markdown. */
  carryFootnotes: boolean
}

/** A list written as Markdown: its kind, and the character that ends its markers, which the list right after it must not share. */
export type WrittenList = { kind: string; delimiter: string }

/** One block, or part of one, as Markdown. */
export type Written = {
  /** The lines, joined by a line break, with no break at the end. */
  text: string
  /** The nodes carried whole in node markers, in document order. */
  kept: DocNode[]
  /** The numbers of the footnote anchors written as `[^N]`, in order. */
  anchors: number[]
  /** Whether `text` was already read back alone and gave its node. */
  checked: boolean
  /** The list this is, when it is a list written as Markdown. */
  list?: WrittenList
}

/** `node` carried whole in a node marker on a line of its own; it always reads back. */
export function markerBlock(node: DocNode): Written {
  return { text: nodeMarker(node), kept: [node], anchors: [], checked: true }
}

/** The attributes marker with `attrs`, on the line after the block it follows. */
export function markerLine(attrs: Record<string, unknown>): string {
  return `${LINE_BREAK}${attrsMarker(attrs)}`
}

/** The marker line `attributes` need after their block: none when the shape gives them. */
export function markerAfter(attributes: BlockAttributes): string {
  return attributes.kind === "marker" ? markerLine(attributes.attrs) : ""
}

/** The `parts` as one piece of Markdown, joined by `separator`; none of its own flags are set. */
export function joinWritten(parts: readonly Written[], separator: string): Written {
  return {
    text: parts.map((part) => part.text).join(separator),
    kept: parts.flatMap((part) => part.kept),
    anchors: parts.flatMap((part) => part.anchors),
    checked: false,
  }
}
