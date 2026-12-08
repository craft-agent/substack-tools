import { canonicalJson } from "./canonical"
import { escapeText, formatDestination } from "./escape"
import { fitsMarkShape, fitsNodeShape, hasOnlyKeys } from "./attributes"
import type { DocMark, DocNode } from "./node"
import { MARK_ORDER, SAID_BY_MARK, type Shape } from "./shape"

/** The order marks are written nested in, outermost first; the reader sorts them back into `MARK_ORDER`, so this is free, and `code`, `subscript` and `superscript` come last because their text is not parsed further. */
const NEST_ORDER: readonly string[] = ["link", "strikethrough", "strong", "em", "subscript", "superscript", "code"]

/** The keys a text may have for its Markdown to say all of it. */
const TEXT_KEYS: readonly string[] = ["type", "text", "marks"]

/** The keys a mark may have for its Markdown to say all of it. */
const MARK_KEYS: readonly string[] = ["type", "attrs"]

/** The marks whose Markdown holds text as it is, so it cannot hold another mark's delimiters. */
const LITERAL_MARKS: ReadonlySet<string> = new Set(["subscript", "superscript", "code"])

/** One text of a line, with its marks in the order they are written nested in. */
export type TextRun = { text: string; marks: DocMark[]; keys: string[] }

/** Text as written, before escaping. */
export type TextPiece = { kind: "text"; text: string }

/** Markdown written as it is: a marker, an anchor. */
export type RawPiece = { kind: "raw"; text: string }

/** A hard line break. */
export type BreakPiece = { kind: "break" }

/** A mark around `children`, written as its delimiter or, when `tag`, as its tag. `open` and `close` are the atoms it was written as, set when the line is laid out. */
export type GroupPiece = {
  kind: "group"
  mark: DocMark
  children: Piece[]
  tag: boolean
  open: number
  close: number
}

/** A part of a line before it is laid out. */
export type Piece = TextPiece | RawPiece | BreakPiece | GroupPiece

/** The position of the mark type `type` in the order marks are nested in. */
function nestRank(type: string): number {
  return NEST_ORDER.indexOf(type)
}

/** Whether `marks` are a set of the marks that have a Markdown form, in the editor's order and without duplicates, each with the attributes the reader would build. */
function areWritable(marks: readonly DocMark[], shape: Shape): boolean {
  let previous = -1
  for (const mark of marks) {
    const rank = MARK_ORDER.indexOf(mark.type)
    if (rank <= previous || !hasOnlyKeys(mark, MARK_KEYS) || !Object.hasOwn(SAID_BY_MARK, mark.type)) return false
    if (!fitsMarkShape(mark, shape)) return false
    if (mark.type === "link") {
      const href = mark.attrs?.href
      if (typeof href !== "string" || formatDestination(href) === undefined) return false
    }
    previous = rank
  }
  return true
}

/** The text `node` is as a run, or `undefined` when it cannot be written as text: it has a key, a mark or attributes the Markdown does not say, or it is empty. */
export function textRunOf(node: DocNode, shape: Shape): TextRun | undefined {
  if (!hasOnlyKeys(node, TEXT_KEYS) || typeof node.text !== "string" || node.text === "") return undefined
  if (!fitsNodeShape(node, shape)) return undefined
  const marks = node.marks ?? []
  if (node.marks !== undefined && marks.length === 0) return undefined
  if (!areWritable(marks, shape)) return undefined
  const nested = [...marks].sort((a, b) => nestRank(a.type) - nestRank(b.type))
  return { text: node.text, marks: nested, keys: nested.map(canonicalJson) }
}

/** The text of `children` when they are all text, joined; `undefined` when one is not. */
export function plainTextOf(children: readonly Piece[]): string | undefined {
  let text = ""
  for (const child of children) {
    if (child.kind !== "text") return undefined
    text += child.text
  }
  return text
}

/** Whether a mark of `type` around `children` can be written as its delimiter at all, whatever stands around it. */
function hasDelimiter(type: string, children: readonly Piece[]): boolean {
  if (!LITERAL_MARKS.has(type)) return true
  const text = plainTextOf(children)
  if (text === undefined || text === "") return false
  if (type === "code") return !/[\r\n]/.test(text)
  return !/\s/.test(text) && escapeText(text) === text
}

/** The group of `mark` around `children`, collected in `groups`. */
function makeGroup(mark: DocMark, children: Piece[], tags: boolean, groups: GroupPiece[]): GroupPiece {
  const group: GroupPiece = {
    kind: "group",
    mark,
    children,
    tag: mark.type !== "link" && (tags || !hasDelimiter(mark.type, children)),
    open: -1,
    close: -1,
  }
  groups.push(group)
  return group
}

/** The pieces of `run[from..to)`, whose marks are the same down to `depth`: consecutive texts with the same mark at `depth` share one group. */
function build(
  run: readonly TextRun[],
  range: { from: number; to: number },
  depth: number,
  options: { tags: boolean; groups: GroupPiece[] },
): Piece[] {
  const pieces: Piece[] = []
  let index = range.from
  while (index < range.to) {
    const item = run[index]!
    const mark = item.marks[depth]
    if (mark === undefined) {
      pieces.push({ kind: "text", text: item.text })
      index += 1
      continue
    }
    let end = index + 1
    while (end < range.to && run[end]!.keys[depth] === item.keys[depth]) end += 1
    const children = build(run, { from: index, to: end }, depth + 1, options)
    pieces.push(makeGroup(mark, children, options.tags, options.groups))
    index = end
  }
  return pieces
}

/** The pieces of a run of consecutive texts, every mark in a group, `tags` writing each group as its tag. The groups are added to `groups`. */
export function buildPieces(run: readonly TextRun[], tags: boolean, groups: GroupPiece[]): Piece[] {
  return build(run, { from: 0, to: run.length }, 0, { tags, groups })
}
