import { sameJson } from "./canonical"
import type { DocMark, DocNode } from "./node"
import { EDITOR_SHAPE, MARK_ORDER, sharedAttributes, type Rest, type Shape } from "./shape"

/** The attributes a Markdown construct says, by name. */
export type Said = Record<string, unknown>

/** A block built from Markdown: the node, the node that takes the attributes a marker carries for it, and what the Markdown says of that node. */
export type Built = { node: DocNode; target: DocNode; said: Said }

/** What builds the document's nodes and marks, each with the attributes its type shares. */
export type Maker = {
  /** A node of `type` that says `said`; `content` is left out when empty. */
  node(type: string, said?: Said, content?: readonly DocNode[]): DocNode
  /** A mark of `type` that says `said`. */
  mark(type: string, said?: Said): DocMark
  /** A text node of `value` with `marks`; `marks` is left out when there are none. */
  text(value: string, marks?: readonly DocMark[]): DocNode
}

/** The attributes of an item that says `said`, where its type shares `rest`; `undefined` when it has none. */
function attributesOf(said: Said, rest: Rest | undefined): Said | undefined {
  if (rest === null || rest === undefined) return Object.keys(said).length === 0 ? undefined : said
  return { ...said, ...rest }
}

/** The `attrs` entry of `attributes`, or nothing. */
function withAttrs(attributes: Said | undefined): { attrs?: Said } {
  return attributes === undefined ? {} : { attrs: attributes }
}

/** The position of mark `type` in the editor's order; a type it does not list comes after the ones it does. */
function markRank(type: string): number {
  const index = MARK_ORDER.indexOf(type)
  return index === -1 ? MARK_ORDER.length : index
}

/** `marks` in the editor's order, a type once (the last of its type, the innermost, wins). */
export function orderMarks(marks: readonly DocMark[]): DocMark[] {
  const byType = new Map<string, DocMark>()
  for (const mark of marks) byType.set(mark.type, mark)
  return [...byType.values()].sort((a, b) => markRank(a.type) - markRank(b.type))
}

/** Whether two texts' marks are the same, both having none included. */
export function sameMarks(a: readonly DocMark[] | undefined, b: readonly DocMark[] | undefined): boolean {
  return sameJson(a ?? [], b ?? [])
}

/** What `like` shares, or what the editor gives when there is no `like`. */
export function shapeOf(like: DocNode | undefined): Shape {
  return like === undefined ? EDITOR_SHAPE : sharedAttributes(like)
}

/** The maker for `shape`. */
export function createMakerFor(shape: Shape): Maker {
  const node = (type: string, said: Said = {}, content: readonly DocNode[] = []): DocNode => ({
    type,
    ...withAttrs(attributesOf(said, shape.nodes[type])),
    ...(content.length === 0 ? {} : { content: [...content] }),
  })
  const mark = (type: string, said: Said = {}): DocMark => ({
    type,
    ...withAttrs(attributesOf(said, shape.marks[type])),
  })
  const text = (value: string, marks: readonly DocMark[] = []): DocNode => ({
    ...node("text"),
    text: value,
    ...(marks.length === 0 ? {} : { marks: [...marks] }),
  })
  return { node, mark, text }
}
