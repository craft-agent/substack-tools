import type { Token } from "markdown-it"

/** A block token with the block tokens between it and its closing token; a token with no closing one has none. */
export type BlockNode = { token: Token; children: BlockNode[] }

/** The nesting value of a token that opens a block. */
const OPENS = 1

/** The nesting value of a token that closes a block. */
const CLOSES = -1

/** `tokens`, markdown-it's flat list, as the tree of blocks their `nesting` describes. A closing token ends its block and is not kept. */
export function buildTree(tokens: readonly Token[]): BlockNode[] {
  const root: BlockNode[] = []
  const open: BlockNode[][] = [root]
  for (const token of tokens) {
    if (token.nesting === CLOSES) {
      if (open.length > 1) open.pop()
      continue
    }
    const node: BlockNode = { token, children: [] }
    open[open.length - 1]!.push(node)
    if (token.nesting === OPENS) open.push(node.children)
  }
  return root
}
