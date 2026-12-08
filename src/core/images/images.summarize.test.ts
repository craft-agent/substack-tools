import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdir, readFile, symlink } from "node:fs/promises"
import { join } from "node:path"
import { toolError } from "../substack/client.testing"
import { rejected } from "../substack/transport.testing"
import { BUILDERS, gifBytes, jpegBytes, pngBytes, sha256 } from "./images.testing"
import { imageTree, type ImageTree } from "./images.tree.testing"
import { MAX_IMAGES } from "./limits"
import { imagesDigest, summarizeImages } from "./summarize"

let tree: ImageTree

beforeEach(async () => {
  tree = await imageTree()
})

afterEach(async () => {
  await tree.remove()
})

describe("summarizeImages", () => {
  test("names each file by kind, size and hash of its bytes, in order of first appearance", async () => {
    const png = pngBytes(5, 6)
    const jpg = jpegBytes(7, 8)
    const gif = gifBytes(9, 10)
    const paths = [
      await tree.put(tree.allowed, "b.jpg", jpg),
      await tree.put(tree.allowed, "dir/a.png", png),
      await tree.put(tree.allowed, "c.gif", gif),
    ]
    expect(await summarizeImages(paths, tree.scope())).toEqual([
      { named: [paths[0]!], name: "b.jpg", kind: "jpeg", bytes: jpg.length, sha256: sha256(jpg) },
      { named: [paths[1]!], name: "a.png", kind: "png", bytes: png.length, sha256: sha256(png) },
      { named: [paths[2]!], name: "c.gif", kind: "gif", bytes: gif.length, sha256: sha256(gif) },
    ])
  })

  test("hashes a file of several chunks", async () => {
    const big = Buffer.concat([pngBytes(1, 1), Buffer.from(Array.from({ length: 300_000 }, (_, i) => i % 251))])
    const path = await tree.put(tree.allowed, "big.png", big)
    expect(await summarizeImages([path], tree.scope())).toMatchObject([{ bytes: big.length, sha256: sha256(big) }])
  })

  test("two paths to one real file are one image that names both, the same path twice only once", async () => {
    const target = await tree.put(tree.allowed, "real.png", pngBytes(1, 1))
    const link = join(tree.allowed, "link.png")
    await symlink(target, link)
    const other = await tree.put(tree.allowed, "other.png", pngBytes(2, 2))
    const images = await summarizeImages([link, other, target, link, target], tree.scope())
    expect(images.map(({ named, name }) => ({ named, name }))).toEqual([
      { named: [link, target], name: "real.png" },
      { named: [other], name: "other.png" },
    ])
  })

  test("a path with ~/ and the same file by its absolute path are one image", async () => {
    const path = await tree.put(tree.home, "a.png", pngBytes(1, 1))
    const images = await summarizeImages(["~/a.png", path], tree.scope({ dirs: [tree.home] }))
    expect(images).toHaveLength(1)
    expect(images[0]?.named).toEqual(["~/a.png", path])
  })

  test("no paths, no images", async () => {
    expect(await summarizeImages([], tree.scope())).toEqual([])
  })

  test("20 files are taken and a 21st is refused before any file is opened", async () => {
    const paths: string[] = []
    for (let n = 0; n < MAX_IMAGES; n++) paths.push(await tree.put(tree.allowed, `${n}.png`, pngBytes(1, n + 1)))
    expect(await summarizeImages(paths, tree.scope())).toHaveLength(MAX_IMAGES)
    expect(await summarizeImages([...paths, paths[0]!], tree.scope())).toHaveLength(MAX_IMAGES)

    // Opening a folder would be `not_a_file`, and the first file of the 20 is not an image at all.
    const never = join(tree.allowed, "21.png")
    await mkdir(never)
    await tree.put(tree.allowed, "0.png", "not an image")
    const error = await toolError(summarizeImages([...paths, never], tree.scope()))
    expect(error.details).toEqual({ reason: "too_many", image: never })
  })

  test("one refused file refuses them all", async () => {
    const good = await tree.put(tree.allowed, "a.png", pngBytes(1, 1))
    const bad = await tree.put(tree.outside, "b.png", pngBytes(1, 1))
    for (const paths of [
      [good, bad],
      [bad, good],
    ]) {
      const error = await toolError(summarizeImages(paths, tree.scope()))
      expect(error.details).toEqual({ reason: "outside_upload_dirs", image: bad })
    }
  })

  test("creates and changes nothing anywhere", async () => {
    const paths = await Promise.all(
      Object.values(BUILDERS).map((builder) => tree.put(tree.allowed, `a.${builder.extension}`, builder.build(2, 2))),
    )
    const before = await tree.snapshot()
    await summarizeImages(paths, tree.scope())
    await toolError(summarizeImages([...paths, join(tree.allowed, "missing.png")], tree.scope()))
    expect(await tree.snapshot()).toEqual(before)
    expect((await readFile(paths[0]!)).equals(BUILDERS.jpeg.build(2, 2))).toBe(true)
  })

  test("an aborted call stops with the abort error, before any file is looked at", async () => {
    const path = await tree.put(tree.allowed, "a.png", pngBytes(1, 1))
    const controller = new AbortController()
    controller.abort()
    const error = await rejected(summarizeImages([path], tree.scope({ signal: controller.signal })))
    expect((error as Error).name).toBe("AbortError")
  })
})

describe("imagesDigest", () => {
  test("is the hash of the images' hashes joined by a line break", () => {
    const images = [{ sha256: sha256("a") }, { sha256: sha256("b") }]
    expect(imagesDigest(images)).toBe(sha256(`${images[0]!.sha256}\n${images[1]!.sha256}`))
    expect(imagesDigest(images)).toMatch(/^[0-9a-f]{64}$/)
  })

  test("is the same for the same images and depends on their order", () => {
    const [a, b] = [{ sha256: sha256("a") }, { sha256: sha256("b") }]
    expect(imagesDigest([a!, b!])).toBe(imagesDigest([{ ...a! }, { ...b! }]))
    expect(imagesDigest([a!, b!])).not.toBe(imagesDigest([b!, a!]))
    expect(imagesDigest([a!])).not.toBe(imagesDigest([a!, a!]))
  })

  test("is defined for no images", () => {
    expect(imagesDigest([])).toBe(sha256(""))
  })
})
