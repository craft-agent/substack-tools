import type { DocNode } from "../document/node"
import type { StagedImage } from "./stage"

/**
 * Writes an uploaded image into its document node: `src`, `width` and `height` of `node.attrs`; every other attribute
 * stays as the converter set it.
 */
export function fillImage(node: DocNode, image: StagedImage, url: string): void {
  node.attrs = { ...node.attrs, src: url, width: image.width, height: image.height }
}
