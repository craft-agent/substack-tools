import type { DocNode } from "../document/node"
import { walkNodes } from "../document/node"

/** The version of the document a Note is posted as. */
const SCHEMA_VERSION = "v1"

/** Where a line of a Note ends, as Python's `str.splitlines` ends one. */
const LINE_BREAK = /\r\n|[\n\r\v\f\x1c-\x1e\x85\p{Zl}\p{Zp}]/u

/** A bare address: it ends on a character that is not punctuation, so a full stop or a bracket after it stays out. */
const ADDRESS = /https?:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?]/g

/** The mark of a link. */
const LINK = "link"

function textNode(text: string): DocNode {
  return { type: "text", text }
}

function linkNode(href: string): DocNode {
  return { type: "text", text: href, marks: [{ type: LINK, attrs: { href } }] }
}

/** The nodes of one line: its text, with each bare address as a linked text of its own. Never an empty text. */
function lineNodes(line: string): DocNode[] {
  const nodes: DocNode[] = []
  let from = 0
  for (const match of line.matchAll(ADDRESS)) {
    if (match.index > from) nodes.push(textNode(line.slice(from, match.index)))
    nodes.push(linkNode(match[0]))
    from = match.index + match[0].length
  }
  if (from < line.length) nodes.push(textNode(line.slice(from)))
  return nodes
}

/** The lines of `text` that are not blank, as they are written, white space inside them kept. */
function paragraphLines(text: string): string[] {
  return text
    .trim()
    .split(LINE_BREAK)
    .filter((line) => line.trim() !== "")
}

/**
 * The document of a Note as Substack takes one: a paragraph for each line of `text` that is not blank, in which a bare
 * `http://` or `https://` address is a linked text. Nothing else is marked, and Markdown is not read.
 */
export function noteDocument(text: string): DocNode {
  return {
    type: "doc",
    attrs: { schemaVersion: SCHEMA_VERSION },
    content: paragraphLines(text).map((line) => ({ type: "paragraph", content: lineNodes(line) })),
  }
}

/** How many addresses `document` links. */
export function linkedAddresses(document: DocNode): number {
  let count = 0
  for (const node of walkNodes(document)) if (node.marks?.some((mark) => mark.type === LINK)) count += 1
  return count
}
