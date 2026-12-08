import type { DocNode } from "./node"

/** What `markdownToDocument` takes besides the Markdown. */
export type FromMarkdownOptions = {
  /** The document to be like: the draft as it is now. Each node built gets the attributes the nodes of its type share there. */
  like?: DocNode
}

/** Markdown that has no form in the document. `line` is the 1-based line it starts on, null when unknown. */
export type Unconverted = {
  kind: "html" | "image_in_text" | "image_source" | "link_title" | "footnote_without_reference"
  line: number | null
}

/** A block image whose source is a local path. `image` is the `image2` node inside the returned document. */
export type LocalImage = { path: string; image: DocNode }

/** What `markdownToDocument` returns. */
export type FromMarkdown = {
  /** `{ type: "doc", content: [...] }`. */
  document: DocNode
  /** The nodes read from node markers, in document order. */
  kept: DocNode[]
  localImages: LocalImage[]
  unconverted: Unconverted[]
}

/** What a conversion collects as it goes: everything in the result but the document. */
export type Collected = Omit<FromMarkdown, "document">
