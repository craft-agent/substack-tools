import { afterEach, describe, expect, test } from "bun:test"
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { markdownToDocument } from "../document/from-markdown"
import { nodeMarker } from "../document/marker"
import type { ErrorCode } from "../errors"
import { pngBytes } from "../images/images.testing"
import { PROFILE_URL } from "../substack/client"
import { toolError } from "../substack/client.testing"
import { LEDGER_FILE } from "../substack/outbox-ledger"
import { readUnsettledWrites } from "../substack/outbox-read"
import { listOutbox } from "../substack/outbox.testing"
import { NOW } from "../substack/pacing.testing"
import { BUTTON, cleanUpCreate, imageNodes, imageUrl, postedDocument } from "./create.testing"
import { API, viewUrl } from "./drafts.testing"
import { draftRevision } from "./revision"
import { draftUpdateOutput } from "./update-schemas"
import { updateDraft } from "./update-send"
import {
  changedBy,
  existingDraft,
  OLD_DOCUMENT,
  OLD_MARKDOWN,
  outboxEntries,
  scheduledDraft,
  updateArgs,
  updateFixture,
  type UpdateFixture,
} from "./update.testing"

afterEach(cleanUpCreate)

const PAUSE = "A new last paragraph."

/** What the whole body of `markdown` is, built like the draft's own, as the write sends it. */
function bodyOf(markdown: string): string {
  return JSON.stringify(markdownToDocument(markdown, { like: OLD_DOCUMENT }).document)
}

/** Checks that a refused call sent nothing that changes the account, opened no ledger and counts no write. */
async function expectNothingSent(fixture: UpdateFixture): Promise<void> {
  expect(fixture.call.writes).toEqual([])
  const { result } = await fixture.call({ kind: "write" }, async (client) => client.report())
  expect(result.wrote).toBe(false)
  expect(await outboxEntries(fixture)).toEqual([])
  expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
}

describe("changing a draft", () => {
  test.each([
    ["the title", { title: " New title " }, { draft_title: "New title" }],
    ["the subtitle", { title: undefined, subtitle: " New sub " }, { draft_subtitle: "New sub" }],
    ["a subtitle that is cleared", { title: undefined, subtitle: "" }, { draft_subtitle: "" }],
    ["a subtitle that is blank", { title: undefined, subtitle: " \n" }, { draft_subtitle: "" }],
    ["the audience", { title: undefined, audience: "only_paid" }, { audience: "only_paid" }],
    [
      "the body",
      { title: undefined, markdown: `${OLD_MARKDOWN}\n${PAUSE}\n` },
      { draft_body: bodyOf(`${OLD_MARKDOWN}\n${PAUSE}\n`) },
    ],
    [
      "all four",
      { title: "T", subtitle: "S", audience: "founding", markdown: OLD_MARKDOWN },
      { draft_title: "T", draft_subtitle: "S", audience: "founding", draft_body: bodyOf(OLD_MARKDOWN) },
    ],
  ])("sends only %s, once, as a PUT to the draft", async (_name, parts, body) => {
    const fixture = await updateFixture()
    await updateDraft(updateArgs(parts), fixture.ctx, fixture.call)
    expect(fixture.call.writes).toHaveLength(1)
    const [write] = fixture.puts()
    expect(write?.method).toBe("PUT")
    expect(write?.url.href).toBe(`${API}/drafts/7`)
    expect(write?.json).toEqual(body)
    expect(Object.keys(write?.json as object).sort()).toEqual(Object.keys(body).sort())
  })

  test("sends the body as text, the document as the draft's own shape builds it", async () => {
    const fixture = await updateFixture()
    await updateDraft(updateArgs({ markdown: `${PAUSE}\n\n${nodeMarker(BUTTON)}` }), fixture.ctx, fixture.call)
    const document = postedDocument(fixture.puts()[0]!)
    expect(typeof (fixture.puts()[0]?.json as { draft_body: unknown }).draft_body).toBe("string")
    expect(document.content?.map((node) => node.type)).toEqual(["paragraph", "button"])
  })

  test("is one call of the write kind: the profile, the draft, then the change", async () => {
    const fixture = await updateFixture()
    await updateDraft(updateArgs({ account: "default" }), fixture.ctx, fixture.call)
    expect(fixture.call.calls).toEqual([{ account: "default", kind: "write" }])
    expect(fixture.call.requests).toEqual([PROFILE_URL, viewUrl(7)])
    expect(fixture.call.writes.map((write) => `${write.method} ${write.url.pathname}`)).toEqual([
      "PUT /api/v1/drafts/7",
    ])
  })

  test("its result is what Substack returned, with the note of a draft that is not scheduled", async () => {
    const fixture = await updateFixture()
    const result = await updateDraft(updateArgs({ title: "New title" }), fixture.ctx, fixture.call)
    expect(result).toEqual({
      account: "default",
      publication: { name: "Ann's Letter", host: "ann.substack.com", role: "admin" },
      draft: expect.objectContaining({
        id: 7,
        title: "New title",
        subtitle: "Old subtitle",
        edit_url: "https://ann.substack.com/publish/post/7",
        scheduled_for: null,
      }),
      images: 0,
      note: "The draft was changed; nothing was published or emailed by this call.",
    })
    expect(draftUpdateOutput.safeParse(result).success).toBe(true)
  })

  test("a scheduled draft is changed, and the note says its release goes out with the change", async () => {
    const reply = scheduledDraft("2026-12-20T08:00:00.000Z")
    const fixture = await updateFixture({
      draft: () => reply,
      put: (request) => ({ ...reply, ...(request.json as object) }),
    })
    const result = await updateDraft(updateArgs({ revision: draftRevision(reply) }), fixture.ctx, fixture.call)
    expect(fixture.puts()).toHaveLength(1)
    expect(result.note).toBe(
      "The draft was changed; nothing was published or emailed by this call. " +
        "It is scheduled for 2026-12-20T08:00:00.000Z, and its release goes out with this change.",
    )
    expect(result.draft.scheduled_for).toBe("2026-12-20T08:00:00.000Z")
  })

  test("names the account the call asked for", async () => {
    const fixture = await updateFixture()
    await updateDraft(updateArgs({ account: "default" }), fixture.ctx, fixture.call)
    expect(fixture.call.calls).toEqual([{ account: "default", kind: "write" }])
  })

  test("writes the step down with the draft's id before it is sent, and leaves nothing behind when it is done", async () => {
    let seen: unknown
    const fixture = await updateFixture({
      put: async (request) => {
        const [dir] = await listOutbox(fixture.outbox.paths)
        seen = JSON.parse(await readFile(join(fixture.outbox.paths.outbox, dir!, LEDGER_FILE), "utf8"))
        return changedBy(request)
      },
    })
    await updateDraft(updateArgs(), fixture.ctx, fixture.call)
    expect(seen).toMatchObject({
      tool: "substack_draft_update",
      publication: "ann.substack.com",
      draft: 7,
      steps: [{ step: "update_draft", decisive: true, status: "sending" }],
    })
    expect(await listOutbox(fixture.outbox.paths)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
  })
})

describe("changing a draft with local images", () => {
  test("uploads a file named twice once and fills both nodes before the change is sent, as one write call", async () => {
    const fixture = await updateFixture()
    const { ctx, call, tree } = fixture
    const path = await tree.put(tree.allowed, "a.png", pngBytes(3, 4))
    const markdown = `${OLD_MARKDOWN}\n![one](${path})\n\ntext\n\n![two](${path})\n`
    const result = await updateDraft(updateArgs({ title: undefined, markdown }), ctx, call)
    expect(result.images).toBe(1)
    expect(call.calls).toEqual([{ account: undefined, kind: "write" }])
    expect(call.writes.map((write) => write.url.pathname)).toEqual(["/api/v1/image", "/api/v1/drafts/7"])
    expect(fixture.uploads()[0]?.form).toEqual({ image: `data:image/png;base64,${pngBytes(3, 4).toString("base64")}` })
    const nodes = imageNodes(postedDocument(fixture.puts()[0]!))
    expect(nodes).toHaveLength(2)
    for (const node of nodes) expect(node.attrs).toMatchObject({ src: imageUrl(1), width: 3, height: 4 })
    expect(await readdir(fixture.outbox.paths.outbox, { recursive: true })).toEqual([])
  })

  test("an image at a URL is left as it is and uploads nothing", async () => {
    const fixture = await updateFixture()
    const markdown = `${OLD_MARKDOWN}\n![a](https://example.com/a.png)\n`
    const result = await updateDraft(updateArgs({ markdown }), fixture.ctx, fixture.call)
    expect(result.images).toBe(0)
    expect(fixture.uploads()).toEqual([])
    expect(imageNodes(postedDocument(fixture.puts()[0]!))[0]?.attrs).toMatchObject({ src: "https://example.com/a.png" })
  })
})

describe("a change that is refused before anything is written", () => {
  test.each<[string, unknown, ErrorCode]>([
    ["a draft that is published", existingDraft({ is_published: true }), "invalid_argument"],
    ["a draft that has changed since it was read", existingDraft({ draft_title: "Edited" }), "stale"],
    ["a reply that is another draft", existingDraft({ id: 8 }), "upstream_error"],
    ["a reply that is no draft", [], "upstream_error"],
  ])("%s sends no change and opens no ledger", async (_name, reply, code) => {
    const fixture = await updateFixture({ draft: () => reply })
    const error = await toolError(updateDraft(updateArgs(), fixture.ctx, fixture.call))
    expect(error.code).toBe(code)
    expect(fixture.call.requests).toEqual([PROFILE_URL, viewUrl(7)])
    await expectNothingSent(fixture)
  })

  test("a body that would lose a node sends no change, and one that may lose it goes through", async () => {
    const fixture = await updateFixture()
    const markdown = "Only this.\n"
    const error = await toolError(updateDraft(updateArgs({ title: undefined, markdown }), fixture.ctx, fixture.call))
    expect(error.details).toMatchObject({ reason: "kept_nodes_changed", dropped: 1, added: 0 })
    await expectNothingSent(fixture)
    await updateDraft(updateArgs({ title: undefined, markdown, replace_unsupported: true }), fixture.ctx, fixture.call)
    expect(fixture.puts()).toHaveLength(1)
    expect(postedDocument(fixture.puts()[0]!).content?.map((node) => node.type)).toEqual(["paragraph"])
  })

  test("an image refused at the run sends no change and leaves no ledger", async () => {
    const fixture = await updateFixture()
    const path = await fixture.tree.put(fixture.tree.outside, "a.png", pngBytes(3, 4))
    const markdown = `${OLD_MARKDOWN}\n![a](${path})\n`
    const error = await toolError(updateDraft(updateArgs({ markdown }), fixture.ctx, fixture.call))
    expect(error.details).toMatchObject({ reason: "outside_upload_dirs", image: path })
    await expectNothingSent(fixture)
  })

  test.each([
    ["no field", { title: undefined }],
    ["a revision that is malformed", { revision: "xyz" }],
    ["Markdown with no form in a document", { markdown: "<div>x</div>" }],
  ])("%s refuses before the call is made", async (_name, parts) => {
    const fixture = await updateFixture()
    const error = await toolError(updateDraft(updateArgs(parts), fixture.ctx, fixture.call))
    expect(error.code).toBe("invalid_argument")
    expect(fixture.call.calls).toEqual([])
  })
})
