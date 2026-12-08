import type { Token } from "markdown-it"
import { blockImageOf, buildBlockImage } from "./images"
import { convertInline, type InlineContext } from "./inline"
import type { Built, Said } from "./make"
import { readMarker } from "./marker"
import { applyAttrsMarker, misplacedMarker } from "./misplaced"
import type { DocNode } from "./node"
import { CONTAINER_NODES } from "./parser"
import type { BlockNode } from "./token-tree"

/** What converting blocks needs. */
export type BlockContext = InlineContext & {
  /** The tokens that stand right after a footnote definition, which markdown-it-footnote removed from the stream. */
  followers: ReadonlySet<Token>
}

/** What a block makes: the block with what a marker may give it, or nodes that no marker belongs to. */
type Made = Built | DocNode[]

/** The block a marker after it would belong to, and whether one already has. */
type Previous = { built: Built; taken: boolean }

/** A container's token type: `container_<name>_open`. */
const CONTAINER_OPEN = /^container_(\w+)_open$/

/** The first digit of a heading tag's name, `h1` to `h6`. */
const HEADING_LEVEL_AT = 1

/** The ordered list's first number when its Markdown does not give one. */
const DEFAULT_START = 1

/** The 1-based line `token` starts on, or `fallback` when it has no place in the source. */
function lineOf(token: Token, fallback: number | null): number | null {
  return token.map === null ? fallback : token.map[0] + 1
}

/** `text` less one trailing line break, which markdown-it adds to the content of every code block. */
function withoutLastBreak(text: string): string {
  return text.endsWith("\n") ? text.slice(0, -1) : text
}

/** A built block that no node says more of than `said`. */
function built(context: BlockContext, type: string, said: Said, content: DocNode[]): Built {
  const node = context.maker.node(type, said, content)
  return { node, target: node, said }
}

/** The inline tokens of `node`, none when it has no inline child. */
function inlineOf(node: BlockNode): readonly Token[] {
  return node.children.find((child) => child.token.type === "inline")?.token.children ?? []
}

/** The paragraph, or the block image, of `node`. */
function convertParagraph(node: BlockNode, context: BlockContext, line: number | null): Made {
  const inline = inlineOf(node)
  const blockImage = blockImageOf(inline)
  if (blockImage !== undefined) return buildBlockImage(blockImage, context.maker, context.collected, line)
  return built(context, "paragraph", {}, convertInline(inline, context, line))
}

/** The list items of `node`, each with its blocks. */
function convertItems(node: BlockNode, context: BlockContext, line: number | null): DocNode[] {
  return node.children
    .filter((item) => item.token.type === "list_item_open")
    .map((item) => context.maker.node("list_item", {}, convertBlocks(item.children, context, lineOf(item.token, line))))
}

/** The blocks of a container, or one empty paragraph when it holds none. */
function convertContainer(node: BlockNode, context: BlockContext, type: string, line: number | null): Made {
  const blocks = convertBlocks(node.children, context, line)
  return built(context, type, {}, blocks.length === 0 ? [context.maker.node("paragraph")] : blocks)
}

/** A token that none of the rules know: a wrapper gives its blocks, a leaf its text as a paragraph. */
function convertOther(node: BlockNode, context: BlockContext, line: number | null): DocNode[] {
  const { token } = node
  if (token.nesting === 1) return convertBlocks(node.children, context, line)
  if (token.children !== null)
    return [context.maker.node("paragraph", {}, convertInline(token.children, context, line))]
  if (token.content.trim() === "") return []
  return [context.maker.node("paragraph", {}, [context.maker.text(token.content.trim())])]
}

/** The block of `node`, a token that is not HTML. */
function convertBlock(node: BlockNode, context: BlockContext, parentLine: number | null): Made {
  const { token } = node
  const line = lineOf(token, parentLine)
  const container = CONTAINER_OPEN.exec(token.type)
  if (container !== null && Object.hasOwn(CONTAINER_NODES, container[1]!)) {
    return convertContainer(node, context, CONTAINER_NODES[container[1] as keyof typeof CONTAINER_NODES], line)
  }
  switch (token.type) {
    case "paragraph_open":
      return convertParagraph(node, context, line)
    case "heading_open": {
      const said = { level: Number(token.tag.slice(HEADING_LEVEL_AT)) }
      return built(context, "heading", said, convertInline(inlineOf(node), context, line))
    }
    case "bullet_list_open":
      return built(context, "bullet_list", {}, convertItems(node, context, line))
    case "ordered_list_open": {
      const start = Number(token.attrGet("start") ?? DEFAULT_START)
      return built(context, "ordered_list", { start, order: start }, convertItems(node, context, line))
    }
    case "blockquote_open":
      return built(context, "blockquote", {}, convertBlocks(node.children, context, line))
    case "hr":
      return built(context, "horizontal_rule", {}, [])
    case "fence":
    case "code_block": {
      const code = withoutLastBreak(token.content)
      const language = token.info.trim()
      const said = { language: language === "" ? null : language }
      return built(context, "code_block", said, code === "" ? [] : [context.maker.text(code)])
    }
    case "math_block":
      return built(context, "latex_block", { persistentExpression: token.content.trim() }, [])
    case "footnote_block_open":
    case "footnote_anchor":
      return []
    default:
      return convertOther(node, context, line)
  }
}

/**
 * The blocks `nodes` make, siblings under one parent. An HTML block is a
 * marker, or is dropped and listed: a node marker is the node itself, here,
 * and an attributes marker gives its attributes to the block built right
 * before it, which must not be a kept node, a footnote definition or a block
 * that has one already, or the marker is misplaced.
 */
export function convertBlocks(
  nodes: readonly BlockNode[],
  context: BlockContext,
  parentLine: number | null,
): DocNode[] {
  const blocks: DocNode[] = []
  let previous: Previous | undefined
  for (const node of nodes) {
    const { token } = node
    if (token.type === "footnote_anchor") continue
    if (token.type === "html_block") {
      const marker = readMarker(token.content)
      if (marker === undefined) {
        context.collected.unconverted.push({ kind: "html", line: lineOf(token, parentLine) })
        previous = undefined
      } else if (marker.kind === "node") {
        context.collected.kept.push(marker.node)
        blocks.push(marker.node)
        previous = undefined
      } else {
        if (previous === undefined || previous.taken || context.followers.has(token)) throw misplacedMarker()
        applyAttrsMarker(previous.built, marker.attrs)
        previous.taken = true
      }
      continue
    }
    const made = convertBlock(node, context, parentLine)
    if (Array.isArray(made)) {
      blocks.push(...made)
      previous = undefined
    } else {
      blocks.push(made.node)
      previous = { built: made, taken: false }
    }
  }
  return blocks
}
