import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { appendFile, mkdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { ToolError } from "../errors"
import { fakeCall, type FakeWrite } from "../substack/call.testing"
import type { SubstackClient } from "../substack/client"
import { toolError } from "../substack/client.testing"
import { pngBytes } from "./images.testing"
import { imageTree, type ImageTree } from "./images.tree.testing"
import { stageImages, type StagedImage } from "./stage"
import { uploadImage } from "./upload"

const API = "https://ann.substack.com/api/v1"
const URL_BACK = "https://substack-post-media.s3.amazonaws.com/public/images/abc.png"

let tree: ImageTree
let staged: StagedImage

beforeEach(async () => {
  tree = await imageTree()
  const dir = join(tree.root, "write")
  await mkdir(dir, { mode: 0o700 })
  const path = await tree.put(tree.allowed, "a.png", pngBytes(3, 4))
  staged = (await stageImages([path], tree.scope(), dir))[0]!
  await rm(path)
})

afterEach(async () => {
  await tree.remove()
})

/** Runs `upload` against a fake client whose write is answered by `answer`; the fake's records come with the outcome. */
async function uploadWith(answer: (request: FakeWrite) => unknown) {
  const call = fakeCall(() => ({}), "default", { write: answer })
  const outcome = call({ kind: "write" }, (client: SubstackClient) => uploadImage(client, API, staged))
  return { call, outcome }
}

describe("uploadImage", () => {
  test("sends the copy as one data URI field to <api>/image and gives the address back", async () => {
    const { call, outcome } = await uploadWith(() => ({ url: URL_BACK }))
    expect((await outcome).result).toBe(URL_BACK)
    expect(call.writes).toHaveLength(1)
    const [write] = call.writes
    expect(write?.method).toBe("POST")
    expect(write?.url.href).toBe(`${API}/image`)
    expect(write?.form).toEqual({ image: `data:image/png;base64,${pngBytes(3, 4).toString("base64")}` })
  })

  test("uploads from the copy after the source is gone", async () => {
    const { outcome } = await uploadWith(() => ({ url: URL_BACK }))
    expect((await outcome).result).toBe(URL_BACK)
  })

  test("a copy changed after staging is refused and nothing is sent", async () => {
    await appendFile(staged.copy, Buffer.from([0]))
    const { call, outcome } = await uploadWith(() => ({ url: URL_BACK }))
    const error = await toolError(outcome)
    expect(error.code).toBe("internal_error")
    expect(error.message).not.toContain(tree.root)
    expect(call.writes).toEqual([])
  })

  test("a copy that is gone is refused and nothing is sent", async () => {
    await rm(staged.copy)
    const { call, outcome } = await uploadWith(() => ({ url: URL_BACK }))
    expect((await toolError(outcome)).code).toBe("internal_error")
    expect(call.writes).toEqual([])
  })

  test("a reply without a usable address is an upstream error, whatever else it holds", async () => {
    const replies = [
      null,
      "https://a.test/x.png",
      [],
      {},
      { url: null },
      { url: 5 },
      { url: ["https://a.test/x.png"] },
      { url: "" },
      { url: "http://a.test/x.png" },
      { url: "not a url" },
      { url: "/relative.png" },
      { Url: "https://a.test/x.png" },
    ]
    for (const reply of replies) {
      const { outcome } = await uploadWith(() => reply)
      const error = await toolError(outcome)
      expect(error.code).toBe("upstream_error")
      expect(error.details).toEqual({ reason: "image_reply" })
    }
  })

  test("an error of the client passes through as it is", async () => {
    const uncertain = new ToolError("uncertain", "The request may have been carried out.")
    const { outcome } = await uploadWith(() => {
      throw uncertain
    })
    expect(await toolError(outcome)).toBe(uncertain)
  })

  test("no error of the upload holds the data URI or the bytes", async () => {
    const payload = pngBytes(3, 4).toString("base64")
    const noAddress = await toolError((await uploadWith(() => ({}))).outcome)
    await appendFile(staged.copy, Buffer.from([0]))
    const changed = await toolError((await uploadWith(() => ({}))).outcome)
    expect([noAddress.code, changed.code]).toEqual(["upstream_error", "internal_error"])
    for (const error of [noAddress, changed]) {
      expect(JSON.stringify([error.message, error.details])).not.toContain(payload)
      expect(JSON.stringify([error.message, error.details])).not.toContain("data:")
    }
  })
})
