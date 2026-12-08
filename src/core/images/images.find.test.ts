import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { chmod, mkdir, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { toolError } from "../substack/client.testing"
import { padded, pngBytes } from "./images.testing"
import { imageTree, type ImageTree } from "./images.tree.testing"
import { MAX_IMAGE_BYTES } from "./limits"
import { summarizeImages } from "./summarize"

let tree: ImageTree

beforeEach(async () => {
  tree = await imageTree()
})

afterEach(async () => {
  await tree.remove()
})

const PNG = pngBytes(2, 3)

/** The details of the refusal of `paths`, which must be an `invalid_argument` error. */
async function refusedWith(paths: string[], scope = tree.scope()): Promise<unknown> {
  const error = await toolError(summarizeImages(paths, scope))
  expect(error.code).toBe("invalid_argument")
  return error.details
}

/** `text` with every other letter in upper case. */
const mixed = (text: string): string => [...text].map((c, i) => (i % 2 === 0 ? c.toUpperCase() : c)).join("")

describe("finding an image", () => {
  test("~/ stands for the scope's home", async () => {
    await tree.put(tree.home, "pics/a.png", PNG)
    const [image] = await summarizeImages(["~/pics/a.png"], tree.scope({ dirs: [tree.home] }))
    expect(image).toMatchObject({ named: ["~/pics/a.png"], name: "a.png", kind: "png" })
  })

  test("a path that is not absolute or ~/ is refused, whatever it holds", async () => {
    for (const image of [
      "a.png",
      "./a.png",
      "../a.png",
      "~a.png",
      "~",
      "~user/a.png",
      "",
      "https://x.test/a.png",
      "a\0/b.png",
    ]) {
      expect(await refusedWith([image])).toEqual({ reason: "not_a_local_path", image })
    }
  })

  test("a file that does not exist, or is below one that is not a folder", async () => {
    const file = await tree.put(tree.allowed, "a.png", PNG)
    for (const image of [
      join(tree.allowed, "missing.png"),
      join(file, "b.png"),
      join(tree.allowed, "x".repeat(5000)),
    ]) {
      expect(await refusedWith([image])).toEqual({ reason: "not_found", image })
    }
  })

  test("a file outside dirs, however its path starts", async () => {
    const image = await tree.put(tree.outside, "a.png", PNG)
    expect(await refusedWith([image])).toEqual({ reason: "outside_upload_dirs", image })
    const dir = join(tree.root, "a")
    await mkdir(dir)
    const near = await tree.put(join(tree.root, "ab"), "b.png", PNG)
    expect(await refusedWith([near], tree.scope({ dirs: [dir] }))).toEqual({
      reason: "outside_upload_dirs",
      image: near,
    })
  })

  test("a directory of dirs that does not exist allows nothing and is no error", async () => {
    const image = await tree.put(tree.allowed, "a.png", PNG)
    const scope = tree.scope({ dirs: [join(tree.root, "nowhere"), tree.allowed] })
    expect(await summarizeImages([image], scope)).toHaveLength(1)
    expect(await refusedWith([image], tree.scope({ dirs: [join(tree.root, "nowhere")] }))).toMatchObject({
      reason: "outside_upload_dirs",
    })
  })

  test("a link inside dirs to a file inside is taken, under the target's name", async () => {
    const target = await tree.put(tree.allowed, "real.png", PNG)
    const link = join(tree.allowed, "link.png")
    await symlink(target, link)
    const [image] = await summarizeImages([link], tree.scope())
    expect(image).toMatchObject({ named: [link], name: "real.png" })
  })

  test("a link inside dirs to a file outside is refused and the message names no target", async () => {
    const target = await tree.put(tree.outside, "secret-target.png", PNG)
    const link = join(tree.allowed, "link.png")
    await symlink(target, link)
    const error = await toolError(summarizeImages([link], tree.scope()))
    expect(error.details).toEqual({ reason: "outside_upload_dirs", image: link })
    expect(error.message).not.toContain("secret-target")
    expect(error.message).not.toContain(tree.root)
  })

  test("a link to a folder that holds the file is judged by the file's real path", async () => {
    await tree.put(tree.outside, "a.png", PNG)
    await symlink(tree.outside, join(tree.allowed, "dir"))
    expect(await refusedWith([join(tree.allowed, "dir", "a.png")])).toMatchObject({ reason: "outside_upload_dirs" })
  })

  test("a file under never is refused even when dirs include it", async () => {
    const inState = await tree.put(tree.state, "a.png", PNG)
    const scope = tree.scope({ dirs: [tree.root] })
    expect(await refusedWith([inState], scope)).toEqual({ reason: "outside_upload_dirs", image: inState })
    const own = await tree.put(tree.outside, "own/b.png", PNG)
    expect(
      await refusedWith([own], tree.scope({ dirs: [tree.root], never: [join(tree.outside, "own")] })),
    ).toMatchObject({
      reason: "outside_upload_dirs",
    })
    const [allowed] = await summarizeImages([await tree.put(tree.allowed, "c.png", PNG)], scope)
    expect(allowed?.name).toBe("c.png")
  })

  test("a link into never is judged by where it lands", async () => {
    const target = await tree.put(tree.state, "a.png", PNG)
    const link = join(tree.allowed, "link.png")
    await symlink(target, link)
    expect(await refusedWith([link], tree.scope({ dirs: [tree.root] }))).toMatchObject({
      reason: "outside_upload_dirs",
    })
  })

  test("a folder that marks a file as sensitive, in any case, whatever dirs allow", async () => {
    const folders = [
      ".git",
      ".ssh",
      ".gnupg",
      ".aws",
      ".azure",
      ".kube",
      ".docker",
      ".config",
      ".password-store",
      "keychains",
    ]
    for (const folder of folders) {
      // Each spelling gets a folder of its own, since a file system may treat the two spellings as one.
      for (const [label, name] of [
        ["same", folder],
        ["mixed", mixed(folder)],
      ] as const) {
        const image = await tree.put(tree.allowed, `${label}/${name}/inner/a.png`, PNG)
        expect(await refusedWith([image])).toEqual({ reason: "sensitive", image })
      }
    }
    const image = await tree.put(join(tree.allowed, ".ssh"), "b.png", PNG)
    expect(await refusedWith([image], tree.scope({ dirs: [join(tree.allowed, ".ssh")] }))).toMatchObject({
      reason: "sensitive",
    })
  })

  test("a name that marks a file as sensitive, in any case", async () => {
    const names = [
      ".env",
      ".env.local.png",
      "id_rsa",
      "id_dsa.png",
      "id_ecdsa.pub",
      "id_ed25519",
      "credentials",
      "credentials.json.png",
      ".netrc",
      ".npmrc",
      ".pgpass",
      ".git-credentials",
      ...[".pem", ".key", ".p12", ".pfx", ".keychain", ".keychain-db", ".kdbx", ".sqlite", ".sqlite3", ".db"].map(
        (end) => `a${end}`,
      ),
    ]
    for (const name of names) {
      for (const [label, spelling] of [
        ["same", name],
        ["mixed", mixed(name)],
      ] as const) {
        const image = await tree.put(tree.allowed, `${label}/${spelling}`, PNG)
        expect(await refusedWith([image])).toEqual({ reason: "sensitive", image })
      }
    }
  })

  test("names and folders that only look like those are taken", async () => {
    const names = [
      ".github/a.png",
      "keychains-old/b.png",
      "environment.png",
      "credit.png",
      "monkey.png",
      "idea_rsa.png",
      "net.png",
    ]
    const paths = await Promise.all(names.map((name) => tree.put(tree.allowed, name, PNG)))
    expect((await summarizeImages(paths, tree.scope())).map((image) => image.name)).toEqual(
      names.map((n) => n.split("/").pop()!),
    )
  })

  test("an extension that is not an image's", async () => {
    for (const name of ["a.txt", "a", "a.png.bak", "a.svg", "a.bmp", "a.tiff", "a.heic", ".png"]) {
      const image = await tree.put(tree.allowed, name, PNG)
      expect(await refusedWith([image])).toEqual({ reason: "not_an_image_name", image })
    }
  })

  test("a folder named like an image, a file that is empty", async () => {
    const dir = join(tree.allowed, "a.png")
    await mkdir(dir)
    expect(await refusedWith([dir])).toEqual({ reason: "not_a_file", image: dir })
    const empty = await tree.put(tree.allowed, "empty.png", Buffer.alloc(0))
    expect(await refusedWith([empty])).toEqual({ reason: "empty", image: empty })
  })

  test("a pipe named like an image is refused, not waited on", async () => {
    const pipe = join(tree.allowed, "pipe.png")
    execFileSync("mkfifo", [pipe])
    expect(await refusedWith([pipe])).toEqual({ reason: "not_a_file", image: pipe })
  })

  test("a file at the size limit is taken and one byte over is not", async () => {
    const exact = await tree.put(tree.allowed, "exact.png", padded(PNG, MAX_IMAGE_BYTES))
    const [image] = await summarizeImages([exact], tree.scope())
    expect(image?.bytes).toBe(MAX_IMAGE_BYTES)
    const over = await tree.put(tree.allowed, "over.png", padded(PNG, MAX_IMAGE_BYTES + 1))
    expect(await refusedWith([over])).toEqual({ reason: "too_large", image: over })
  })

  test("a file the process cannot read is forbidden, not refused as an argument", async () => {
    if (process.getuid?.() === 0) return
    const image = await tree.put(tree.allowed, "locked.png", PNG)
    await chmod(image, 0o000)
    const error = await toolError(summarizeImages([image], tree.scope()))
    expect(error.code).toBe("forbidden")
    expect(error.details).toEqual({ reason: "unreadable", image })
    expect(error.message).not.toContain(tree.root)
  })

  test("no message names a path", async () => {
    const outside = await tree.put(tree.outside, "a.png", PNG)
    const bad = await tree.put(tree.allowed, "a.txt", PNG)
    await writeFile(join(tree.allowed, "text.png"), "plain text")
    for (const image of [outside, bad, join(tree.allowed, "text.png"), join(tree.allowed, "gone.png")]) {
      expect((await toolError(summarizeImages([image], tree.scope()))).message).not.toContain(tree.root)
    }
  })
})
