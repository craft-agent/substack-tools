import { afterEach, describe, expect, test } from "bun:test"
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { markdownToDocument } from "../document/from-markdown"
import { pngBytes } from "../images/images.testing"
import { PROFILE_URL } from "../substack/client"
import { LEDGER_FILE } from "../substack/outbox-ledger"
import { readUnsettledWrites } from "../substack/outbox-read"
import { listOutbox } from "../substack/outbox.testing"
import { NOW } from "../substack/pacing.testing"
import { createDraft } from "./create-send"
import {
  BODY,
  CREATED_ID,
  TITLE,
  cleanUpCreate,
  createArgs,
  createFixture,
  imageNodes,
  imageUrl,
  postedDocument,
} from "./create.testing"
import { draftCreateOutput, PRIVATE_DRAFT_NOTE } from "./write-schemas"

afterEach(cleanUpCreate)

const API = "https://ann.substack.com/api/v1"

describe("creating a draft", () => {
  test("posts the title, the subtitle, the document, the byline and the audience, once", async () => {
    const { ctx, call } = await createFixture()
    await createDraft(createArgs({ title: ` ${TITLE} `, subtitle: " Sub ", audience: "only_paid" }), ctx, call)
    expect(call.writes).toHaveLength(1)
    const [write] = call.writes
    expect(write?.method).toBe("POST")
    expect(write?.url.href).toBe(`${API}/drafts`)
    expect(write?.json).toEqual({
      draft_title: TITLE,
      draft_subtitle: "Sub",
      draft_body: JSON.stringify(markdownToDocument(BODY).document),
      draft_bylines: [{ id: 7, is_guest: false }],
      audience: "only_paid",
      draft_section_id: null,
      section_chosen: true,
      write_comment_permissions: "everyone",
    })
    expect(typeof (write?.json as { draft_body: unknown }).draft_body).toBe("string")
  })

  test("sends an empty subtitle and the audience everyone when the call names none", async () => {
    const { ctx, call } = await createFixture()
    await createDraft(createArgs(), ctx, call)
    expect(call.writes[0]?.json).toMatchObject({ draft_subtitle: "", audience: "everyone" })
  })

  test("is one call of the write kind, with one profile request, and its result is what Substack returned", async () => {
    const { ctx, call } = await createFixture()
    const result = await createDraft(createArgs(), ctx, call)
    expect(call.calls).toEqual([{ account: undefined, kind: "write" }])
    expect(call.requests).toEqual([PROFILE_URL])
    expect(result).toEqual({
      account: "default",
      publication: { name: "Ann's Letter", host: "ann.substack.com", role: "admin" },
      draft: expect.objectContaining({
        id: CREATED_ID,
        title: TITLE,
        audience: "everyone",
        edit_url: `https://ann.substack.com/publish/post/${CREATED_ID}`,
      }),
      images: 0,
      note: PRIVATE_DRAFT_NOTE,
    })
    expect(PRIVATE_DRAFT_NOTE).toBe(
      "The draft is private until a person publishes it; nothing was published or emailed.",
    )
    expect(draftCreateOutput.safeParse(result).success).toBe(true)
  })

  test("names the account the call asked for", async () => {
    const { ctx, call } = await createFixture()
    await createDraft(createArgs({ account: "default" }), ctx, call)
    expect(call.calls).toEqual([{ account: "default", kind: "write" }])
  })

  test("writes the step down before it is sent, and leaves nothing behind when it is done", async () => {
    let seen: unknown
    const fixture = await createFixture({
      draft: async () => {
        const [dir] = await listOutbox(fixture.outbox.paths)
        seen = JSON.parse(await readFile(join(fixture.outbox.paths.outbox, dir!, LEDGER_FILE), "utf8"))
        return { id: CREATED_ID, draft_title: TITLE }
      },
    })
    await createDraft(createArgs(), fixture.ctx, fixture.call)
    expect(seen).toMatchObject({
      tool: "substack_draft_create",
      publication: "ann.substack.com",
      steps: [{ step: "create_draft", decisive: true, status: "sending" }],
    })
    expect(await listOutbox(fixture.outbox.paths)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
  })
})

describe("creating a draft with local images", () => {
  test("uploads a file named twice once and fills both nodes with its address, width and height", async () => {
    const fixture = await createFixture()
    const { ctx, call, tree } = fixture
    const path = await tree.put(tree.allowed, "a.png", pngBytes(3, 4))
    const markdown = `![one](${path})\n\ntext\n\n![two](${path})`
    const result = await createDraft(createArgs({ markdown }), ctx, call)
    expect(result.images).toBe(1)
    expect(fixture.uploads()).toHaveLength(1)
    expect(fixture.uploads()[0]?.url.href).toBe(`${API}/image`)
    expect(fixture.uploads()[0]?.form).toEqual({ image: `data:image/png;base64,${pngBytes(3, 4).toString("base64")}` })
    const nodes = imageNodes(postedDocument(fixture.drafts()[0]!))
    expect(nodes).toHaveLength(2)
    for (const node of nodes) expect(node.attrs).toMatchObject({ src: imageUrl(1), width: 3, height: 4 })
  })

  test("uploads each file in order of first appearance, then sends the draft, as one write call", async () => {
    const fixture = await createFixture()
    const { ctx, call, tree } = fixture
    const a = await tree.put(tree.allowed, "a.png", pngBytes(3, 4))
    const b = await tree.put(tree.allowed, "b.png", pngBytes(5, 6))
    await createDraft(createArgs({ markdown: `![b](${b})\n\n![a](${a})` }), ctx, call)
    expect(call.calls).toEqual([{ account: undefined, kind: "write" }])
    expect(call.writes.map((write) => write.url.pathname)).toEqual(["/api/v1/image", "/api/v1/image", "/api/v1/drafts"])
    const nodes = imageNodes(postedDocument(fixture.drafts()[0]!))
    expect(nodes.map((node) => node.attrs)).toMatchObject([
      { src: imageUrl(1), width: 5, height: 6 },
      { src: imageUrl(2), width: 3, height: 4 },
    ])
  })

  test("leaves no copy of an image and no ledger when the draft is made", async () => {
    const fixture = await createFixture()
    const { ctx, call, tree } = fixture
    const path = await tree.put(tree.allowed, "a.png", pngBytes(3, 4))
    await createDraft(createArgs({ markdown: `![a](${path})` }), ctx, call)
    expect(await readdir(fixture.outbox.paths.outbox, { recursive: true })).toEqual([])
  })

  test("an image at a URL is left as it is and uploads nothing", async () => {
    const fixture = await createFixture()
    const markdown = "![a](https://example.com/a.png)"
    const result = await createDraft(createArgs({ markdown }), fixture.ctx, fixture.call)
    expect(result.images).toBe(0)
    expect(fixture.uploads()).toEqual([])
    expect(imageNodes(postedDocument(fixture.drafts()[0]!))[0]?.attrs).toMatchObject({
      src: "https://example.com/a.png",
    })
  })
})
