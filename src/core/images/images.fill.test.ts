import { expect, test } from "bun:test"
import { markdownToDocument } from "../document/from-markdown"
import type { DocNode } from "../document/node"
import { fillImage } from "./fill"
import type { StagedImage } from "./stage"

const STAGED: StagedImage = {
  named: ["/work/a.png"],
  name: "a.png",
  kind: "png",
  bytes: 70,
  sha256: "0".repeat(64),
  copy: "/state/00.png",
  mime: "image/png",
  width: 640,
  height: 480,
}

const URL_BACK = "https://substack-post-media.s3.amazonaws.com/public/images/abc.png"

test("fillImage writes src, width and height into the document's own node and nothing else", () => {
  const { document, localImages } = markdownToDocument("Before.\n\n![A cat](/work/a.png)\n\nAfter.")
  const [{ image, path }] = localImages as [(typeof localImages)[number]]
  expect(path).toBe("/work/a.png")
  const before = structuredClone(image.attrs)
  const { type, content } = image

  fillImage(image, STAGED, URL_BACK)

  expect(image.attrs).toEqual({ ...before, src: URL_BACK, width: 640, height: 480 })
  expect(Object.keys(image.attrs!)).toEqual(Object.keys(before!))
  expect(image.attrs).toMatchObject({ alt: "A cat", href: null })
  expect(image.type).toBe(type)
  expect(image.content).toBe(content)
  expect(document.content![1]!.content![0]).toBe(image)
  expect(document.content![1]!.content![0]!.attrs).toMatchObject({ src: URL_BACK, width: 640, height: 480 })
})

test("fillImage keeps the other attributes the converter gave, such as a width the Markdown's marker said", () => {
  const { localImages } = markdownToDocument("![](/work/a.png)")
  const image = localImages[0]!.image
  image.attrs = { ...image.attrs, resizeWidth: 300, belowTheFold: true }
  fillImage(image, STAGED, URL_BACK)
  expect(image.attrs).toMatchObject({ resizeWidth: 300, belowTheFold: true, src: URL_BACK, width: 640, height: 480 })
})

test("fillImage gives a node without attributes the three", () => {
  const node: DocNode = { type: "image2" }
  fillImage(node, STAGED, URL_BACK)
  expect(node).toEqual({ type: "image2", attrs: { src: URL_BACK, width: 640, height: 480 } })
})
