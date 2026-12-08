import { image, type ImageOptions } from "./builders.testing"
import { markdownToDocument } from "./from-markdown"
import type { FromMarkdown, FromMarkdownOptions } from "./markdown-result"
import { parseDocument, type DocNode } from "./node"

/** A block image as the editor's shape builds it from Markdown: the sizes and the type are not known. */
export const plainImage = (options: ImageOptions): DocNode =>
  image({ height: null, width: null, type: null, ...options })

/** `markdownToDocument` of `markdown`, which must give a document `parseDocument` reads. */
export function convert(markdown: string, options?: FromMarkdownOptions): FromMarkdown {
  const result = markdownToDocument(markdown, options)
  parseDocument(result.document)
  return result
}

/** The blocks of the document `markdown` makes. */
export const blocksOf = (markdown: string, options?: FromMarkdownOptions): DocNode[] =>
  convert(markdown, options).document.content ?? []
