import type { DocNode } from "./node"
import type { WrittenList } from "./written"

/** The most digits a number that starts a list item may have. */
const MAX_NUMBER = 999_999_999

/** The delimiter a kind of list is written with, and the one it changes to when the list right before it is of the same kind and has used the first. */
const LIST_DELIMITERS: Readonly<Record<string, readonly [string, string]>> = {
  bullet_list: ["-", "*"],
  ordered_list: [".", ")"],
}

/** The delimiter of a list of `kind` that follows `previous`, so the two do not read as one list. */
export function delimiterAfter(kind: string, previous: WrittenList | undefined): string {
  const [primary, alternate] = LIST_DELIMITERS[kind]!
  return previous?.kind === kind && previous.delimiter === primary ? alternate : primary
}

/** The number the ordered list `node` of `count` items starts from, or `undefined` when its `start` and `order` are not one positive integer the markers can count up from. */
export function orderedStart(node: DocNode, count: number): number | undefined {
  const { start, order } = node.attrs ?? {}
  if (typeof start !== "number" || !Number.isInteger(start) || start < 1 || start !== order) return undefined
  return start + count - 1 <= MAX_NUMBER ? start : undefined
}

/**
 * Whether the items of a list are written with no blank line: each is one
 * paragraph, optionally followed by one nested list. A nested ordered list
 * must count from 1 there, or it cannot interrupt the paragraph above it.
 */
export function isTight(items: readonly DocNode[]): boolean {
  return items.every((item) => {
    const blocks = item.content ?? []
    const [first, second] = blocks
    if (first?.type !== "paragraph" || blocks.length > 2) return false
    return (
      second === undefined ||
      second.type === "bullet_list" ||
      (second.type === "ordered_list" && second.attrs?.start === 1)
    )
  })
}
