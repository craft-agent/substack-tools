import type { Token } from "markdown-it"
import { decodePercent } from "./parser"
import type { Built, Maker } from "./make"
import type { Collected } from "./markdown-result"

/** The image of a paragraph that is only an image, and the link around it when there is one. */
export type BlockImage = { image: Token; link: Token | null }

/** A source that is left alone: `http://`, `https://` or `//`, whatever the case. */
const REMOTE_SOURCE = /^(?:https?:)?\/\//i

/** A source that is a path on this machine: absolute, or under the home directory. */
const LOCAL_SOURCE = /^(?:\/|~\/)/

/** The token types the alt text of an image reads the text of. */
const ALT_TEXT_TYPES = new Set(["text", "text_special", "code_inline"])

/** The token types the alt text of an image reads as a space. */
const ALT_SPACE_TYPES = new Set(["softbreak", "hardbreak"])

/** The text of an image's alt: its children's text, concatenated. */
export function altOf(image: Token): string {
  let alt = ""
  for (const child of image.children ?? []) {
    if (ALT_TEXT_TYPES.has(child.type)) alt += child.content
    else if (ALT_SPACE_TYPES.has(child.type)) alt += " "
    else if (child.type === "image") alt += altOf(child)
  }
  return alt
}

/** The block image `children` make, when a paragraph of them is only an image, alone or in a link; line breaks around are ignored. */
export function blockImageOf(children: readonly Token[] | null): BlockImage | undefined {
  const parts = (children ?? []).filter(
    (token) => token.type !== "softbreak" && !(token.type === "text" && token.content === ""),
  )
  const [first, second, third] = parts
  if (parts.length === 1 && first!.type === "image") return { image: first!, link: null }
  if (parts.length === 3 && first!.type === "link_open" && second!.type === "image" && third!.type === "link_close") {
    return { image: second!, link: first! }
  }
  return undefined
}

/** The captioned image of `block`, with a caption when the image has a title. A local source is collected; a source of neither kind is listed. */
export function buildBlockImage(block: BlockImage, maker: Maker, collected: Collected, line: number | null): Built {
  const src = String(block.image.attrGet("src") ?? "")
  const said = {
    src,
    alt: altOf(block.image) || null,
    href: block.link === null ? null : String(block.link.attrGet("href") ?? ""),
  }
  const image = maker.node("image2", said)
  const title = String(block.image.attrGet("title") ?? "")
  const caption = title === "" ? [] : [maker.node("caption", {}, [maker.text(title)])]
  if (block.link?.attrGet("title") != null) collected.unconverted.push({ kind: "link_title", line })
  if (!REMOTE_SOURCE.test(src)) {
    if (LOCAL_SOURCE.test(src)) collected.localImages.push({ path: decodePercent(src), image })
    else collected.unconverted.push({ kind: "image_source", line })
  }
  return { node: maker.node("captionedImage", {}, [image, ...caption]), target: image, said }
}
