import { isRecord } from "../describe"
import { ToolError } from "../errors"

/** One mark on a text. */
export type DocMark = { type: string; attrs?: Record<string, unknown>; [key: string]: unknown }

/** One node of Substack's document. Unknown keys are kept as they are. */
export type DocNode = {
  type: string
  attrs?: Record<string, unknown>
  content?: DocNode[]
  marks?: DocMark[]
  text?: string
  [key: string]: unknown
}

/** The deepest nesting a document may have, the root being depth 1. */
export const MAX_DOCUMENT_DEPTH = 100

/** The most nodes a document may have. */
export const MAX_DOCUMENT_NODES = 50_000

/** The type of a document's root node. */
const ROOT_TYPE = "doc"

/** Whether `value` is a string with something other than whitespace in it. */
function isName(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== ""
}

/** Whether `value` is a mark: a plain object with a name and, when it has them, plain-object `attrs`. */
function isMarkShape(value: unknown): value is DocMark {
  return isRecord(value) && isName(value.type) && (value.attrs === undefined || isRecord(value.attrs))
}

/**
 * Whether `value` is a node, and every node under its `content` too, within
 * `MAX_DOCUMENT_DEPTH` and `MAX_DOCUMENT_NODES`. It walks with a stack, so a
 * deep value cannot overflow the call stack.
 */
export function isNodeShape(value: unknown): value is DocNode {
  const pending: Array<{ candidate: unknown; depth: number }> = [{ candidate: value, depth: 1 }]
  let count = 0
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    count += 1
    if (count > MAX_DOCUMENT_NODES || entry.depth > MAX_DOCUMENT_DEPTH) return false
    const node = entry.candidate
    if (!isRecord(node) || !isName(node.type)) return false
    if (node.attrs !== undefined && !isRecord(node.attrs)) return false
    if (node.text !== undefined && typeof node.text !== "string") return false
    if (node.marks !== undefined && !(Array.isArray(node.marks) && node.marks.every(isMarkShape))) return false
    if (node.content !== undefined) {
      if (!Array.isArray(node.content)) return false
      for (const child of node.content) pending.push({ candidate: child, depth: entry.depth + 1 })
    }
  }
  return true
}

/** `value` as a document, or `upstream_error`. The value itself is returned, not a copy, and never echoed. */
export function parseDocument(value: unknown): DocNode {
  if (isRecord(value) && value.type === ROOT_TYPE && isNodeShape(value)) return value
  throw new ToolError("upstream_error", "The draft's body is not a document this tool can read.", {
    details: { reason: "unexpected_document" },
  })
}

/** Every node of `node`, itself first, depth first, in document order. */
export function* walkNodes(node: DocNode): Generator<DocNode, void, undefined> {
  const pending: DocNode[] = [node]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    yield next
    const children = next.content ?? []
    for (let index = children.length - 1; index >= 0; index -= 1) pending.push(children[index]!)
  }
}
