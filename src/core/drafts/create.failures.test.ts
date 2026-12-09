import { afterEach, describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { ToolError } from "../errors"
import { pngBytes } from "../images/images.testing"
import { PROFILE_URL } from "../substack/client"
import { failure, uncertain } from "../substack/client-reply"
import { toolError } from "../substack/client.testing"
import { IN_PROGRESS_GRACE_MS, readUnsettledWrites } from "../substack/outbox-read"
import { listOutbox } from "../substack/outbox.testing"
import { NOW } from "../substack/pacing.testing"
import { createDraft, LOOK_MARGIN_MS } from "./create-send"
import {
  BODY,
  CREATED_ID,
  TITLE,
  cleanUpCreate,
  createArgs,
  createFixture,
  createdDraft,
  outboxText,
  type CreateAnswers,
} from "./create.testing"
import { draftsReply } from "./drafts.testing"

afterEach(cleanUpCreate)

const LOOK_URL = "https://ann.substack.com/api/v1/drafts?filter=draft&offset=0&limit=10"

/** Substack's own `uncertain`: a server error on the request that creates the draft. */
const SERVER_ERROR = (): never => {
  throw uncertain("status", "ann.substack.com/api/v1/drafts answered with status 500.", { status: 500 })
}

/** Checks that neither the message, the details nor anything in the outbox holds the title or the body. */
async function expectNoText(error: ToolError, fixture: Awaited<ReturnType<typeof createFixture>>): Promise<void> {
  const shown = JSON.stringify([error.message, error.details])
  expect(shown).not.toContain(TITLE)
  expect(shown).not.toContain(BODY)
  const stored = await outboxText(fixture.outbox.paths)
  expect(stored).not.toContain(TITLE)
  expect(stored).not.toContain(BODY)
}

/** Creates the draft against `answers` and gives the error it fails with. */
async function failed(answers: CreateAnswers, markdown = BODY) {
  const fixture = await createFixture(answers)
  const error = await toolError(createDraft(createArgs({ markdown }), fixture.ctx, fixture.call))
  return { fixture, error }
}

describe("a draft Substack refuses", () => {
  test("a 400 is an upstream error, not uncertain, and leaves no ledger", async () => {
    const refusal = new ToolError("upstream_error", "ann.substack.com/api/v1/drafts answered with status 400.", {
      details: { reason: "status", status: 400 },
    })
    const { fixture, error } = await failed({
      draft: () => {
        throw refusal
      },
    })
    expect(error).toBe(refusal)
    expect(fixture.drafts()).toHaveLength(1)
    expect(fixture.call.requests).toEqual([PROFILE_URL])
    expect(await listOutbox(fixture.outbox.paths)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
  })
})

describe("a draft that may have been created", () => {
  const found = (changed: number) => () =>
    draftsReply([createdDraft({ draft_updated_at: new Date(changed).toISOString() })])

  test.each([
    [
      "found",
      { listing: found(NOW) },
      { look: "found", draft: CREATED_ID },
      "a draft with this title is listed now, id 31",
    ],
    ["not_found", { listing: () => draftsReply([]) }, { look: "not_found" }, "no draft with this title is listed yet"],
    [
      "failed",
      {
        listing: () => {
          throw failure("upstream_error", "status", "listing refused", { status: 502 })
        },
      },
      { look: "failed" },
      "the drafts could not be read afterwards",
    ],
  ] as const)(
    "a server error is uncertain, and one look (%s) is reported as a hint",
    async (_outcome, listing, details, hint) => {
      const { fixture, error } = await failed({ ...listing, draft: SERVER_ERROR })
      expect(error.code).toBe("uncertain")
      expect(error.details).toEqual({ reason: "status", status: 500, step: "create_draft", ...details })
      expect(error.message).toContain("answered with status 500. The request may have been carried out.")
      expect(error.message).toContain("The draft may have been created.")
      expect(error.message).toContain(`Hint only: ${hint}`)
      expect(error.message).toContain("`substack_draft_read` `list`")
      expect(error.message).toContain("do not create this draft again before a person has looked")
      expect((error.cause as ToolError).code).toBe("uncertain")
      expect(fixture.drafts()).toHaveLength(1)
      expect(fixture.call.requests).toEqual([PROFILE_URL, LOOK_URL])
      expect(fixture.call.calls).toEqual([{ account: undefined, kind: "write" }])
      await expectNoText(error, fixture)
    },
  )

  test("the ledger stays with the draft step uncertain, and no image copy beside it", async () => {
    const fixture = await createFixture({ draft: SERVER_ERROR })
    const path = await fixture.tree.put(fixture.tree.allowed, "a.png", pngBytes(3, 4))
    await toolError(createDraft(createArgs({ markdown: `![a](${path})` }), fixture.ctx, fixture.call))
    expect(fixture.uploads()).toHaveLength(1)
    const unsettled = await readUnsettledWrites(fixture.outbox.paths, NOW)
    expect(unsettled.writes).toMatchObject([
      { tool: "substack_draft_create", publication: "ann.substack.com", step: "create_draft", status: "uncertain" },
    ])
    expect(await readdir(fixture.outbox.paths.outbox, { recursive: true })).toEqual([
      expect.stringMatching(/^[0-9a-f]{32}$/),
      expect.stringMatching(/^[0-9a-f]{32}\/ledger\.json$/),
    ])
  })

  test.each([
    ["a draft last changed a minute before the call began", NOW - LOOK_MARGIN_MS, "found"],
    ["a draft last changed more than a minute before it began", NOW - LOOK_MARGIN_MS - 1, "not_found"],
    ["a draft last changed after the call began", NOW + 5000, "found"],
  ])("the look takes %s", async (_name, changed, look) => {
    const { error } = await failed({ listing: found(changed), draft: SERVER_ERROR })
    expect(error.details).toMatchObject({ look })
  })

  test.each([
    ["another title", { draft_title: "Another" }],
    ["no time of its last change", { draft_updated_at: undefined }],
    ["a time of its last change that is no time", { draft_updated_at: "yesterday" }],
    ["a time of creation alone", { draft_updated_at: undefined, draft_created_at: new Date(NOW).toISOString() }],
    ["no id", { id: undefined }],
  ])("the look does not take a draft with %s", async (_name, parts) => {
    const { error } = await failed({ listing: () => draftsReply([createdDraft(parts)]), draft: SERVER_ERROR })
    expect(error.details).toMatchObject({ look: "not_found" })
  })

  test("the look takes a draft as the list gives one, with no time of creation", async () => {
    const listed = createdDraft()
    expect(listed).not.toHaveProperty("draft_created_at")
    const { error } = await failed({ listing: () => draftsReply([listed]), draft: SERVER_ERROR })
    expect(error.details).toMatchObject({ look: "found", draft: CREATED_ID })
  })

  test("the look reads a listing that is a bare list, and one that is neither", async () => {
    const bare = await failed({ listing: () => [createdDraft()], draft: SERVER_ERROR })
    expect(bare.error.details).toMatchObject({ look: "found", draft: CREATED_ID })
    const neither = await failed({ listing: () => "surprise", draft: SERVER_ERROR })
    expect(neither.error.details).toMatchObject({ look: "failed" })
  })

  test.each([[{}], [[]], [null], [{ id: 0 }], [{ id: "31" }], [{ id: 1.5 }]])(
    "a 2xx reply that is no draft (%p) is uncertain, with the look",
    async (reply) => {
      const { fixture, error } = await failed({ draft: () => reply })
      expect(error.code).toBe("uncertain")
      expect(error.details).toMatchObject({ reason: "unexpected_reply", step: "create_draft", look: "not_found" })
      expect(fixture.drafts()).toHaveLength(1)
      expect((await readUnsettledWrites(fixture.outbox.paths, NOW)).writes).toMatchObject([
        { step: "create_draft", status: "uncertain" },
      ])
    },
  )

  test("a failure that is not uncertain gets no look", async () => {
    const { fixture } = await failed({
      draft: () => {
        throw failure("rate_limited", "substack", "slow down")
      },
    })
    expect(fixture.call.requests).toEqual([PROFILE_URL])
  })
})

describe("an abort", () => {
  test("during the draft step passes untouched and leaves the step as being sent", async () => {
    const aborted = Object.assign(new Error("aborted"), { name: "AbortError" })
    const fixture = await createFixture({
      draft: () => {
        throw aborted
      },
    })
    await expect(createDraft(createArgs(), fixture.ctx, fixture.call)).rejects.toBe(aborted)
    expect(fixture.call.requests).toEqual([PROFILE_URL])
    expect((await readUnsettledWrites(fixture.outbox.paths, NOW + IN_PROGRESS_GRACE_MS)).writes).toMatchObject([
      { step: "create_draft", status: "unanswered" },
    ])
  })
})

describe("images that fail", () => {
  test("an upload that is uncertain is no write: upstream_error, nothing saved, no draft and no ledger", async () => {
    const fixture = await createFixture({ image: SERVER_ERROR })
    const path = await fixture.tree.put(fixture.tree.allowed, "a.png", pngBytes(3, 4))
    const error = await toolError(createDraft(createArgs({ markdown: `![a](${path})` }), fixture.ctx, fixture.call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toEqual({ reason: "image_upload", image: path })
    expect(error.message).toContain("may or may not have reached Substack's image store")
    expect(error.message).toContain("Nothing was saved to a draft")
    expect(error.message).toContain("can be made again")
    expect((error.cause as ToolError).code).toBe("uncertain")
    expect(fixture.drafts()).toEqual([])
    expect(await listOutbox(fixture.outbox.paths)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
    await expectNoText(error, fixture)
  })

  test("names the image by the path as it was given when the file is named twice", async () => {
    const fixture = await createFixture({ image: SERVER_ERROR })
    const path = await fixture.tree.put(fixture.tree.allowed, "a.png", pngBytes(3, 4))
    const markdown = `![a](${path})\n\n![b](${path})`
    const error = await toolError(createDraft(createArgs({ markdown }), fixture.ctx, fixture.call))
    expect(error.details).toEqual({ reason: "image_upload", image: path })
    expect(fixture.uploads()).toHaveLength(1)
  })

  test("any other failure of an upload passes through as it is", async () => {
    const refusal = new ToolError("upstream_error", "refused", { details: { reason: "status", status: 400 } })
    const fixture = await createFixture({
      image: () => {
        throw refusal
      },
    })
    const path = await fixture.tree.put(fixture.tree.allowed, "a.png", pngBytes(3, 4))
    await expect(createDraft(createArgs({ markdown: `![a](${path})` }), fixture.ctx, fixture.call)).rejects.toBe(
      refusal,
    )
    expect(fixture.drafts()).toEqual([])
    expect(await listOutbox(fixture.outbox.paths)).toEqual([])
  })

  test("an image refused at the run refuses before any write request and leaves no ledger", async () => {
    const fixture = await createFixture()
    const path = await fixture.tree.put(fixture.tree.outside, "a.png", pngBytes(3, 4))
    const error = await toolError(createDraft(createArgs({ markdown: `![a](${path})` }), fixture.ctx, fixture.call))
    expect(error.details).toMatchObject({ reason: "outside_upload_dirs", image: path })
    expect(fixture.call.writes).toEqual([])
    expect(await listOutbox(fixture.outbox.paths)).toEqual([])
  })

  test("an image that vanished after the prompt refuses before any write request", async () => {
    const fixture = await createFixture()
    const error = await toolError(
      createDraft(createArgs({ markdown: `![a](${fixture.tree.allowed}/gone.png)` }), fixture.ctx, fixture.call),
    )
    expect(error.details).toMatchObject({ reason: "not_found" })
    expect(fixture.call.writes).toEqual([])
    expect(await listOutbox(fixture.outbox.paths)).toEqual([])
  })
})
