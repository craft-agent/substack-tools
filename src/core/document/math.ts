/**
 * The block rule of `markdown-it-dollarmath` 0.5.0 (`math_block_dollar`),
 * ported without labels and without a renderer.
 *
 * Ported from https://github.com/executablebooks/markdown-it-dollarmath
 * (itself a port of `mdit-py-plugins`' dollarmath), MIT License,
 * Copyright (c) 2021 Chris Sewell. The license text is in
 * THIRD_PARTY_NOTICES.md.
 *
 * Changes from the original: blank lines may stand between the delimiters; a
 * line less indented than the enclosing block ends the search, as it does for
 * a fence; the content is read line by line, as the enclosing blocks see it,
 * so a quote's `>` is not in it; a rule called in `silent` mode (to see
 * whether the line ends a paragraph) pushes no token; and the search that found no closing delimiter
 * is remembered, so a text of unclosed `$$` lines is read in linear time.
 */
import type { MarkdownIt, StateBlock } from "markdown-it"

/** The delimiter that opens and closes a math block. */
const MARKER = "$$"

/** The char code of `$`. */
const DOLLAR = 0x24

/** The indentation, in columns, from which a line is code, not a block. */
const CODE_INDENT = 4

/** The shortest text, trimmed, that holds an opening delimiter, a closing one and something between them on one line. */
const MIN_ONE_LINE_LENGTH = 3

/** The block rules whose blocks a math block may interrupt, as the original's Python port registers it. */
const INTERRUPTS = ["paragraph", "reference", "blockquote", "list"]

/** The name of the rule and of the token it makes. */
const RULE_NAME = "math_block"

/** A search that read lines `from` up to `stop` and found no closing delimiter. */
type Miss = { blkIndent: number; from: number; stop: number; byIndent: boolean; endLine: number }

/** The last failed search of each parse. */
const misses = new WeakMap<StateBlock, Miss>()

/** Where a block ends: the line of its closing delimiter and the end of its content. */
type Closing = { line: number; contentEnd: number }

/** The position in the source where the text of `line` ends, less its closing delimiter, when `text` ends with one. */
function contentEndOf(text: string, lineEnd: number): number | undefined {
  const trimmed = text.trimEnd()
  return trimmed.endsWith(MARKER) ? lineEnd - MARKER.length - (text.length - trimmed.length) : undefined
}

/** Whether a failed search covers every line a search from `from` would read. */
function isKnownMiss(state: StateBlock, from: number, endLine: number): boolean {
  const miss = misses.get(state)
  return (
    miss !== undefined &&
    miss.blkIndent === state.blkIndent &&
    miss.from <= from &&
    from <= miss.stop &&
    (miss.byIndent || endLine <= miss.endLine)
  )
}

/** The closing delimiter of the block that opens at `startPos` on `startLine`, or `undefined` when there is none. */
function findClosing(
  state: StateBlock,
  startLine: number,
  endLine: number,
  startPos: number,
  lineEnd: number,
): Closing | undefined {
  const first = state.src.slice(startPos, lineEnd)
  if (first.trim().length > MIN_ONE_LINE_LENGTH) {
    const contentEnd = contentEndOf(first, lineEnd)
    if (contentEnd !== undefined) return { line: startLine, contentEnd }
  }
  const from = startLine + 1
  if (isKnownMiss(state, from, endLine)) return undefined
  let line = from
  for (; line < endLine; line += 1) {
    const start = state.bMarks[line] + state.tShift[line]
    const end = state.eMarks[line]
    if (start < end && state.sCount[line] < state.blkIndent) break
    const contentEnd = contentEndOf(state.src.slice(start, end), end)
    if (contentEnd !== undefined) return { line, contentEnd }
  }
  misses.set(state, { blkIndent: state.blkIndent, from, stop: line, byIndent: line < endLine, endLine })
  return undefined
}

/**
 * The text between the delimiters of the block that opens at `startPos`. The
 * lines are read as the blocks around them see them, so a quote's `>` or a
 * list item's indent is not in it.
 */
function contentOf(state: StateBlock, startLine: number, startPos: number, lineEnd: number, closing: Closing): string {
  const opening = state.src.slice(startPos + MARKER.length, closing.line === startLine ? closing.contentEnd : lineEnd)
  if (closing.line === startLine) return opening
  const between =
    closing.line - startLine > 1 ? [state.getLines(startLine + 1, closing.line, state.blkIndent, false)] : []
  const last = state.src.slice(state.bMarks[closing.line] + state.tShift[closing.line], closing.contentEnd)
  return [opening, ...between, last].join("\n")
}

/** The block rule: `$$ … $$`, on one line or over several, blank lines included. */
function mathBlock(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  const startPos = state.bMarks[startLine] + state.tShift[startLine]
  const lineEnd = state.eMarks[startLine]
  if (state.sCount[startLine] - state.blkIndent >= CODE_INDENT) return false
  if (startPos + MARKER.length > lineEnd) return false
  if (state.src.charCodeAt(startPos) !== DOLLAR || state.src.charCodeAt(startPos + 1) !== DOLLAR) return false
  const closing = findClosing(state, startLine, endLine, startPos, lineEnd)
  if (closing === undefined) return false
  if (silent) return true
  state.line = closing.line + 1
  const token = state.push(RULE_NAME, "math", 0)
  token.block = true
  token.content = contentOf(state, startLine, startPos, lineEnd, closing).trim()
  token.markup = MARKER
  token.map = [startLine, state.line]
  return true
}

/** The plugin that adds the `math_block` rule before `fence`, where it can interrupt a paragraph. */
export function mathBlockPlugin(md: MarkdownIt): void {
  md.block.ruler.before("fence", RULE_NAME, mathBlock, { alt: INTERRUPTS })
}
