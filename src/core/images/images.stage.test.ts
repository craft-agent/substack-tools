import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { rejected } from "../substack/transport.testing"
import { toolError } from "../substack/client.testing"
import { BUILDERS, gifBytes, jpegBytes, pngBytes, sha256, webpBytes } from "./images.testing"
import { imageTree, type ImageTree } from "./images.tree.testing"
import { stageImages } from "./stage"

let tree: ImageTree
let dir: string

beforeEach(async () => {
  tree = await imageTree()
  dir = join(tree.root, "write")
  await mkdir(dir, { mode: 0o700 })
})

afterEach(async () => {
  await tree.remove()
})

describe("stageImages", () => {
  test("copies each file once under a number and the kind's extension, mode 600, byte for byte", async () => {
    const files = [
      { name: "a.JPEG", bytes: jpegBytes(30, 40), copy: "00.jpg", mime: "image/jpeg", kind: "jpeg" },
      { name: "b.png", bytes: pngBytes(5, 6), copy: "01.png", mime: "image/png", kind: "png" },
      { name: "c.gif", bytes: gifBytes(7, 8), copy: "02.gif", mime: "image/gif", kind: "gif" },
      { name: "d.webp", bytes: webpBytes("lossless", 9, 10), copy: "03.webp", mime: "image/webp", kind: "webp" },
    ] as const
    const paths = await Promise.all(files.map((file) => tree.put(tree.allowed, file.name, file.bytes)))
    const staged = await stageImages(paths, tree.scope(), dir)
    expect(staged).toEqual([
      {
        named: [paths[0]],
        name: "a.JPEG",
        kind: "jpeg",
        bytes: files[0].bytes.length,
        sha256: sha256(files[0].bytes),
        copy: join(dir, "00.jpg"),
        mime: "image/jpeg",
        width: 30,
        height: 40,
      },
      {
        named: [paths[1]],
        name: "b.png",
        kind: "png",
        bytes: files[1].bytes.length,
        sha256: sha256(files[1].bytes),
        copy: join(dir, "01.png"),
        mime: "image/png",
        width: 5,
        height: 6,
      },
      {
        named: [paths[2]],
        name: "c.gif",
        kind: "gif",
        bytes: files[2].bytes.length,
        sha256: sha256(files[2].bytes),
        copy: join(dir, "02.gif"),
        mime: "image/gif",
        width: 7,
        height: 8,
      },
      {
        named: [paths[3]],
        name: "d.webp",
        kind: "webp",
        bytes: files[3].bytes.length,
        sha256: sha256(files[3].bytes),
        copy: join(dir, "03.webp"),
        mime: "image/webp",
        width: 9,
        height: 10,
      },
    ])
    expect((await readdir(dir)).sort()).toEqual(files.map((file) => file.copy))
    for (const [index, file] of files.entries()) {
      const copy = staged[index]!.copy
      expect((await readFile(copy)).equals(file.bytes)).toBe(true)
      expect((await stat(copy)).mode & 0o777).toBe(0o600)
    }
  })

  test("two paths to one file make one copy, and the copy outlives the source", async () => {
    const path = await tree.put(tree.allowed, "a.png", pngBytes(2, 2))
    const staged = await stageImages([path, `${tree.allowed}/../allowed/a.png`], tree.scope(), dir)
    expect(staged).toHaveLength(1)
    expect(staged[0]?.named).toHaveLength(2)
    await rm(path)
    expect((await readFile(staged[0]!.copy)).equals(pngBytes(2, 2))).toBe(true)
  })

  test("no paths, no copies", async () => {
    expect(await stageImages([], tree.scope(), dir)).toEqual([])
    expect(await readdir(dir)).toEqual([])
  })

  test("a failure on the third file removes the copies already made and only those", async () => {
    const paths = await Promise.all(
      ["a", "b", "c"].map((name) => tree.put(tree.allowed, `${name}.png`, pngBytes(1, 1))),
    )
    await writeFile(join(dir, "02.png"), "somebody else's")
    const error = await toolError(stageImages(paths, tree.scope(), dir))
    expect(error.code).toBe("internal_error")
    expect(await readdir(dir)).toEqual(["02.png"])
    expect(await readFile(join(dir, "02.png"), "utf8")).toBe("somebody else's")
  })

  test("a copy that would overwrite a file fails and leaves that file alone", async () => {
    const path = await tree.put(tree.allowed, "a.png", pngBytes(1, 1))
    await writeFile(join(dir, "00.png"), "kept")
    const error = await toolError(stageImages([path], tree.scope(), dir))
    expect(error.code).toBe("internal_error")
    expect(await readFile(join(dir, "00.png"), "utf8")).toBe("kept")
  })

  test("a directory that is missing is the tool's own failure and names no path", async () => {
    const path = await tree.put(tree.allowed, "a.png", pngBytes(1, 1))
    const missing = join(tree.root, "missing")
    const error = await toolError(stageImages([path], tree.scope(), missing))
    expect(error.code).toBe("internal_error")
    expect(error.message).not.toContain(tree.root)
  })

  test("a file that fails the checks stages nothing", async () => {
    const good = await tree.put(tree.allowed, "a.png", pngBytes(1, 1))
    const bad = await tree.put(tree.outside, "b.png", pngBytes(1, 1))
    expect((await toolError(stageImages([good, bad], tree.scope(), dir))).code).toBe("invalid_argument")
    expect(await readdir(dir)).toEqual([])
  })

  test("the size is read from the copy, and a file that gives none is refused with its copies removed", async () => {
    const first = await tree.put(tree.allowed, "a.png", pngBytes(11, 12))
    const noSize = await tree.put(tree.allowed, "b.png", pngBytes(0, 5))
    const noFrame = await tree.put(tree.allowed, "c.jpg", jpegBytes(5, 5, { without: "end" }))
    for (const bad of [noSize, noFrame]) {
      const error = await toolError(stageImages([first, bad], tree.scope(), dir))
      expect(error.details).toEqual({ reason: "not_an_image", image: bad })
      expect(await readdir(dir)).toEqual([])
    }
    expect((await stageImages([first], tree.scope(), dir))[0]).toMatchObject({ width: 11, height: 12 })
  })

  test("every kind's builder is staged at its size", async () => {
    for (const [kind, builder] of Object.entries(BUILDERS)) {
      const path = await tree.put(tree.allowed, `${kind}.${builder.extension}`, builder.build(4200, 6300))
      const [image] = await stageImages([path], tree.scope(), await mkdirIn(kind))
      expect(image).toMatchObject({ kind, width: 4200, height: 6300 })
    }
  })

  test("an aborted call stages nothing and stops with the abort error", async () => {
    const path = await tree.put(tree.allowed, "a.png", pngBytes(1, 1))
    const controller = new AbortController()
    controller.abort()
    const error = await rejected(stageImages([path], tree.scope({ signal: controller.signal }), dir))
    expect((error as Error).name).toBe("AbortError")
    expect(await readdir(dir)).toEqual([])
  })
})

async function mkdirIn(name: string): Promise<string> {
  const path = join(dir, name)
  await mkdir(path)
  return path
}
