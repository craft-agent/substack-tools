import { sameJson } from "./canonical"
import type { DocMark, DocNode } from "./node"
import { restOf, SAID_BY_MARK, SAID_BY_NODE, type Rest, type Shape } from "./shape"

/** The keys a block may have for its Markdown to say all of it. */
export const BLOCK_KEYS: readonly string[] = ["type", "attrs", "content"]

/** The keys a text may have, with no marks, for its Markdown to say all of it. */
export const PLAIN_TEXT_KEYS: readonly string[] = ["type", "text"]

/** What the attributes of a block that has a form come to: the shape's alone, or a marker carries what differs. */
export type BlockAttributes = { kind: "shape" } | { kind: "marker"; attrs: Record<string, unknown> }

/** Whether `item` has no key besides `allowed`. */
export function hasOnlyKeys(item: object, allowed: readonly string[]): boolean {
  return Object.keys(item).every((key) => allowed.includes(key))
}

/** Whether the attributes of a node or a mark its Markdown says `saidCount` of, and whose `rest` is the others, are what the reader builds where the shape shares `shared`. */
export function fitsShape(rest: Rest, shared: Rest | undefined, saidCount: number): boolean {
  const target = shared ?? null
  if (sameJson(rest, target)) return true
  return target === null && rest !== null && Object.keys(rest).length === 0 && saidCount > 0
}

/** The number of attributes the Markdown of a node of `type` says. */
function saidCountOf(type: string): number {
  return Object.hasOwn(SAID_BY_NODE, type) ? SAID_BY_NODE[type]!.length : 0
}

/** The number of attributes the Markdown of a mark of `type` says. */
function saidCountOfMark(type: string): number {
  return Object.hasOwn(SAID_BY_MARK, type) ? SAID_BY_MARK[type]!.length : 0
}

/** Whether `node`'s attributes are what the reader builds for its type without a marker. */
export function fitsNodeShape(node: DocNode, shape: Shape): boolean {
  return fitsShape(restOf("node", node), shape.nodes[node.type], saidCountOf(node.type))
}

/** Whether `mark`'s attributes are what the reader builds for its type. */
export function fitsMarkShape(mark: DocMark, shape: Shape): boolean {
  return fitsShape(restOf("mark", mark), shape.marks[mark.type], saidCountOfMark(mark.type))
}

/**
 * How the attributes of `node` are given back: the shape's, or a marker after
 * it that carries the ones the Markdown does not say. `undefined` when no
 * marker can do it: the node cannot take one (`markable` false) or it has no
 * `attrs` where the shape has some, which a marker cannot take away.
 */
export function blockAttributes(node: DocNode, shape: Shape, markable: boolean): BlockAttributes | undefined {
  if (fitsNodeShape(node, shape)) return { kind: "shape" }
  const rest = restOf("node", node)
  if (!markable || rest === null) return undefined
  return { kind: "marker", attrs: { ...rest } }
}
