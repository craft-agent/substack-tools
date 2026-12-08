import type { MarkdownIt } from "markdown-it"

/** The name of the block rule that takes a line of HTML whole. */
const HTML_BLOCK = "html_block"

/** The indentation, in columns, from which a line is code, not a block. */
const CODE_INDENT = 4

/** A line that starts with a node marker's comment and goes on, after the comment, with something that is not whitespace. */
const MARKER_BEFORE_TEXT = /^<!--[ \t]*substack-node:(?:(?!-->).)*-->[ \t]*\S/

/**
 * The plugin that makes a node marker followed by text on its line part of a
 * paragraph. `markdown-it` takes any line that starts with a comment as an HTML
 * block, the whole line, which a marker cannot be read from when text follows
 * it. This declines such a line, in validation mode too, so the line is a
 * paragraph's and the comment reaches the line's inline content as HTML. A
 * marker alone on its line, any other comment and an attributes marker are
 * left to the rule it wraps.
 */
export function markerLinePlugin(md: MarkdownIt): void {
  const html = md.block.ruler.__rules__.find((rule) => rule.name === HTML_BLOCK)
  if (html === undefined) throw new Error(`markdown-it has no ${HTML_BLOCK} rule`)
  const { fn, alt } = html
  md.block.ruler.at(
    HTML_BLOCK,
    (state, startLine, endLine, silent) => {
      if (state.sCount[startLine]! - state.blkIndent < CODE_INDENT) {
        const start = state.bMarks[startLine]! + state.tShift[startLine]!
        if (MARKER_BEFORE_TEXT.test(state.src.slice(start, state.eMarks[startLine]))) return false
      }
      return fn(state, startLine, endLine, silent)
    },
    { alt: [...alt] },
  )
}
