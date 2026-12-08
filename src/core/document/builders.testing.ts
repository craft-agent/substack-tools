import { Buffer } from "node:buffer"
import type { DocMark, DocNode } from "./node"
import { EDITOR_SHAPE } from "./shape"

/** `text` as base64url without padding, the payload form of a marker. */
export const b64 = (text: string): string => Buffer.from(text, "utf8").toString("base64url")

/** A made-up image size, in pixels, for the images the builders make. */
const IMAGE_HEIGHT = 683
const IMAGE_WIDTH = 1024

/** A node of `type` with `attrs` and, when there are any, `content`. */
function node(type: string, attrs: Record<string, unknown> | undefined, content: readonly DocNode[]): DocNode {
  return {
    type,
    ...(attrs === undefined ? {} : { attrs }),
    ...(content.length === 0 ? {} : { content: [...content] }),
  }
}

/** The document of `blocks`. */
export const doc = (...blocks: DocNode[]): DocNode => node("doc", undefined, blocks)

/** A paragraph of `inline`, left aligned as the editor writes it. */
export const p = (...inline: DocNode[]): DocNode => node("paragraph", { textAlign: null }, inline)

/** A paragraph of `inline` aligned to `align`. */
export const aligned = (align: string, ...inline: DocNode[]): DocNode => node("paragraph", { textAlign: align }, inline)

/** A heading of `level`. */
export const h = (level: number, ...inline: DocNode[]): DocNode => node("heading", { level, textAlign: null }, inline)

/** A text with `marks`; no `marks` key when there are none. */
export const text = (value: string, ...marks: DocMark[]): DocNode => ({
  type: "text",
  text: value,
  ...(marks.length === 0 ? {} : { marks }),
})

/** The `strong` mark. */
export const strong = (): DocMark => ({ type: "strong" })

/** The `em` mark. */
export const em = (): DocMark => ({ type: "em" })

/** The `code` mark. */
export const code = (): DocMark => ({ type: "code" })

/** The `strikethrough` mark. */
export const strike = (): DocMark => ({ type: "strikethrough" })

/** The `subscript` mark. */
export const sub = (): DocMark => ({ type: "subscript" })

/** The `superscript` mark. */
export const sup = (): DocMark => ({ type: "superscript" })

/** A `link` mark to `href` with the attributes the editor adds. */
export const link = (href: string): DocMark => ({
  type: "link",
  attrs: { href, ...EDITOR_SHAPE.marks.link },
})

/** A hard line break. */
export const br = (): DocNode => ({ type: "hard_break" })

/** A bullet list of `items`. */
export const ul = (...items: DocNode[]): DocNode => node("bullet_list", undefined, items)

/** An ordered list that counts from `start`. */
export const ol = (start: number, ...items: DocNode[]): DocNode =>
  node("ordered_list", { start, order: start, type: null }, items)

/** A list item of `blocks`. */
export const li = (...blocks: DocNode[]): DocNode => node("list_item", undefined, blocks)

/** A blockquote of `blocks`. */
export const quote = (...blocks: DocNode[]): DocNode => node("blockquote", undefined, blocks)

/** A horizontal rule. */
export const hr = (): DocNode => ({ type: "horizontal_rule" })

/** A code block in `language` (or none) of `value`; an empty value gives no content. */
export const codeBlock = (language: string | null, value: string): DocNode =>
  node("code_block", { language }, value === "" ? [] : [text(value)])

/** What `image` takes: the Markdown-visible attributes, a caption, and any attribute to override. */
export type ImageOptions = {
  src: string
  alt: string | null
  href?: string | null
  caption?: DocNode[]
  [attribute: string]: unknown
}

/** An image in a `captionedImage`, with all eighteen attributes the editor writes and, optionally, a caption. */
export function image({ src, alt, href = null, caption, ...overrides }: ImageOptions): DocNode {
  const image2: DocNode = {
    type: "image2",
    attrs: {
      src,
      ...EDITOR_SHAPE.nodes.image2,
      height: IMAGE_HEIGHT,
      width: IMAGE_WIDTH,
      alt,
      type: "image/png",
      href,
      ...overrides,
    },
  }
  return node("captionedImage", undefined, [
    image2,
    ...(caption === undefined ? [] : [node("caption", undefined, caption)]),
  ])
}

/** The anchor of footnote `number` inside a line. */
export const footnoteAnchor = (number: number): DocNode => ({ type: "footnoteAnchor", attrs: { number } })

/** Footnote `number` of `blocks`. */
export const footnote = (number: number, ...blocks: DocNode[]): DocNode => node("footnote", { number }, blocks)

/** A LaTeX block of `expression` with the editor's `id`. */
export const latex = (expression: string, id: string): DocNode => ({
  type: "latex_block",
  attrs: { persistentExpression: expression, id },
})

/** A pullquote of `blocks`. */
export const pullquote = (...blocks: DocNode[]): DocNode =>
  node("pullquote", { ...EDITOR_SHAPE.nodes.pullquote }, blocks)

/** A callout of `blocks`. */
export const callout = (...blocks: DocNode[]): DocNode => node("calloutBlock", undefined, blocks)
