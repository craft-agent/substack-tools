import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { toolError } from "../substack/client.testing"
import { BUILDERS, gifBytes, jpegBytes, pngBytes, webpBytes } from "./images.testing"
import { imageTree, type ImageTree } from "./images.tree.testing"
import { IMAGE_FORMATS, kindOfName, type ImageKind } from "./kinds"
import { summarizeImages } from "./summarize"

let tree: ImageTree

beforeEach(async () => {
  tree = await imageTree()
})

afterEach(async () => {
  await tree.remove()
})

const KINDS = Object.keys(BUILDERS) as ImageKind[]

const EXTENSIONS: Record<ImageKind, string[]> = {
  jpeg: [".jpg", ".jpeg", ".JPG", ".JpEg"],
  png: [".png", ".PNG"],
  gif: [".gif", ".GIF"],
  webp: [".webp", ".WebP"],
}

describe("the kinds of image", () => {
  test("each extension names its kind in any case, and no other name names one", () => {
    for (const kind of KINDS) {
      for (const extension of EXTENSIONS[kind]) expect(kindOfName(`/a/b${extension}`)).toBe(kind)
    }
    for (const name of ["/a/b", "/a/b.txt", "/a/.png", "/a/b.png.txt", "/a/constructor", "/a/b.toString"]) {
      expect(kindOfName(name)).toBeUndefined()
    }
  })

  test("each kind's canonical extension and media type", () => {
    expect(IMAGE_FORMATS).toEqual({
      jpeg: { extension: "jpg", mime: "image/jpeg" },
      png: { extension: "png", mime: "image/png" },
      gif: { extension: "gif", mime: "image/gif" },
      webp: { extension: "webp", mime: "image/webp" },
    })
  })

  test("a signature is taken under the extensions of its kind", async () => {
    for (const kind of KINDS) {
      for (const [index, extension] of EXTENSIONS[kind].entries()) {
        const name = `${kind}-${index}${extension}`
        const path = await tree.put(tree.allowed, name, BUILDERS[kind].build(3, 4))
        const [image] = await summarizeImages([path], tree.scope())
        expect(image).toMatchObject({ kind, name })
      }
    }
  })

  test("a signature under the extension of another kind is refused", async () => {
    for (const kind of KINDS) {
      for (const other of KINDS.filter((candidate) => candidate !== kind)) {
        const image = await tree.put(
          tree.allowed,
          `${kind}-as-${other}.${BUILDERS[other].extension}`,
          BUILDERS[kind].build(3, 4),
        )
        const error = await toolError(summarizeImages([image], tree.scope()))
        expect(error.details).toEqual({ reason: "not_an_image", image })
      }
    }
  })

  test("both versions of GIF, and a WebP is a RIFF of the WEBP form", async () => {
    const files = {
      "a87.gif": gifBytes(1, 1, "87a"),
      "a89.gif": gifBytes(1, 1, "89a"),
      "b.webp": webpBytes("extended", 1, 1),
    }
    for (const [name, bytes] of Object.entries(files)) {
      await tree.put(tree.allowed, name, bytes)
      expect(await summarizeImages([`${tree.allowed}/${name}`], tree.scope())).toHaveLength(1)
    }
    const wave = Buffer.from(webpBytes("lossy", 1, 1))
    wave.write("WAVE", 8, "latin1")
    const notRiff = Buffer.from(webpBytes("lossy", 1, 1))
    notRiff.write("RIFX", 0, "latin1")
    for (const [name, bytes] of [
      ["wave.webp", wave],
      ["notriff.webp", notRiff],
      ["gif90.gif", Buffer.from("GIF90a\0\0\0\0")],
    ] as const) {
      const image = await tree.put(tree.allowed, name, bytes)
      expect((await toolError(summarizeImages([image], tree.scope()))).details).toMatchObject({
        reason: "not_an_image",
      })
    }
  })

  test("text named like an image, and a signature cut short, are refused", async () => {
    const cut = [
      pngBytes(1, 1).subarray(0, 7),
      jpegBytes(1, 1).subarray(0, 2),
      gifBytes(1, 1).subarray(0, 5),
      webpBytes("lossy", 1, 1).subarray(0, 11),
    ]
    const names = ["text.png", "cut.png", "cut.jpg", "cut.gif", "cut.webp"]
    const bodies = [Buffer.from("not an image\n"), ...cut]
    for (const [index, name] of names.entries()) {
      const image = await tree.put(tree.allowed, name, bodies[index]!)
      expect((await toolError(summarizeImages([image], tree.scope()))).details).toEqual({
        reason: "not_an_image",
        image,
      })
    }
  })
})
