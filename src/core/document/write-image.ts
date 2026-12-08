import {
  blockAttributes,
  BLOCK_KEYS,
  fitsNodeShape,
  hasOnlyKeys,
  PLAIN_TEXT_KEYS,
  type BlockAttributes,
} from "./attributes"
import { escapeText, formatDestination, formatTitle } from "./escape"
import type { DocNode } from "./node"
import { restOf } from "./shape"
import { markerLine, type Written, type WriteContext } from "./written"

/** The keys the image of a captioned image may have for its Markdown to say all of it. */
const IMAGE_KEYS: readonly string[] = ["type", "attrs"]

/** What the Markdown of a block image says of its `image2`; `emptyAlt` is whether the alt is `""`, not `null`. */
type ImageSaid = { src: string; alt: string; emptyAlt: boolean; href: string | null }

/** What the Markdown says of the `image2` node `image`, or `undefined` when its attributes are not ones it can: no source, an alt that is neither text nor null. */
function imageSaid(image: DocNode): ImageSaid | undefined {
  const attrs = image.attrs
  if (attrs === undefined || !hasOnlyKeys(image, IMAGE_KEYS)) return undefined
  const { src, alt, href } = attrs
  if (typeof src !== "string" || !Object.hasOwn(attrs, "alt") || !Object.hasOwn(attrs, "href")) return undefined
  if (alt !== null && typeof alt !== "string") return undefined
  if (href !== null && typeof href !== "string") return undefined
  return { src, alt: alt ?? "", emptyAlt: alt === "", href }
}

/**
 * The attributes marker the image needs, or `undefined` when it needs none: the
 * one `attributes` asks for, and all of the image's other attributes with `alt: ""`
 * when its alt is the empty text, which an empty alt in the Markdown alone reads as
 * `null`. A marker replaces what the shape gives, so it carries them all.
 */
function markerAttrs(
  image: DocNode,
  attributes: BlockAttributes,
  said: ImageSaid,
): Record<string, unknown> | undefined {
  if (said.emptyAlt) return { ...restOf("node", image), alt: "" }
  return attributes.kind === "marker" ? attributes.attrs : undefined
}

/** The title the caption `node` is, the text it holds, or `undefined` when it holds more than one text with no marks. */
function captionTitle(node: DocNode, ctx: WriteContext): string | undefined {
  if (
    node.type !== "caption" ||
    !hasOnlyKeys(node, BLOCK_KEYS) ||
    blockAttributes(node, ctx.shape, false) === undefined
  ) {
    return undefined
  }
  const [only, ...others] = node.content ?? []
  if (only === undefined || others.length > 0 || only.type !== "text" || !hasOnlyKeys(only, PLAIN_TEXT_KEYS)) {
    return undefined
  }
  const { text } = only
  return typeof text === "string" && text !== "" && fitsNodeShape(only, ctx.shape) ? text : undefined
}

/**
 * The Markdown of the captioned image `node`: `![alt](src "caption")`, in a
 * link when the image has an `href`, and a marker after it for what the shape
 * does not give the image. `undefined` when it is more than an image and a
 * caption of plain text.
 */
export function writeImage(node: DocNode, ctx: WriteContext): Written | undefined {
  if (!hasOnlyKeys(node, BLOCK_KEYS) || blockAttributes(node, ctx.shape, false) === undefined) return undefined
  const [image, caption, ...others] = node.content ?? []
  if (image === undefined || image.type !== "image2" || others.length > 0) return undefined
  const said = imageSaid(image)
  const attributes = blockAttributes(image, ctx.shape, true)
  const title = caption === undefined ? undefined : captionTitle(caption, ctx)
  if (said === undefined || attributes === undefined || (caption !== undefined && title === undefined)) return undefined
  const source = formatDestination(said.src)
  const link = said.href === null ? undefined : formatDestination(said.href)
  if (source === undefined || (said.href !== null && link === undefined)) return undefined
  const picture = `![${escapeText(said.alt)}](${source}${title === undefined ? "" : ` ${formatTitle(title)}`})`
  const line = link === undefined ? picture : `[${picture}](${link})`
  const attrs = markerAttrs(image, attributes, said)
  const marker = attrs === undefined ? "" : markerLine(attrs)
  return { text: line + marker, kept: [], anchors: [], checked: false }
}
