import { afterEach, describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { ToolError } from "../errors"
import { pngBytes } from "../images/images.testing"
import { PROFILE_URL } from "../substack/client"
import { failure, uncertain } from "../substack/client-reply"
import { toolError } from "../substack/client.testing"
import { IN_PROGRESS_GRACE_MS, readUnsettledWrites } from "../substack/outbox-read"
import { NOW } from "../substack/pacing.testing"
import { BODY, TITLE, cleanUpCreate, outboxText } from "./create.testing"
import { viewUrl } from "./drafts.testing"
import { updateDraft } from "./update-send"
import {
  changedBy,
  existingDraft,
  OLD_MARKDOWN,
  outboxEntries,
  updateArgs,
  updateFixture,
  type UpdateAnswers,
  type UpdateFixture,
} from "./update.testing"

afterEach(cleanUpCreate)

/** Substack's own `uncertain`: a server error on the request that changes the draft. */
const SERVER_ERROR = (): never => {
  throw uncertain("status", "ann.substack.com/api/v1/drafts/7 answered with status 500.", { status: 500 })
}

/** Checks that neither the message, the details nor anything in the outbox holds the title or the body. */
async function expectNoText(error: ToolError, fixture: UpdateFixture): Promise<void> {
  const shown = JSON.stringify([error.message, error.details])
  const stored = await outboxText(fixture.outbox.paths).catch(() => "")
  for (const text of [TITLE, BODY]) {
    expect(shown).not.toContain(text)
    expect(stored).not.toContain(text)
  }
}

/** Changes the draft against `answers` with a title and a body no error may hold, and gives the error it fails with. */
async function failed(answers: UpdateAnswers, parts: Record<string, unknown> = {}) {
  const fixture = await updateFixture(answers)
  const args = updateArgs({ title: TITLE, markdown: `${OLD_MARKDOWN}\n${BODY}\n`, ...parts })
  const error = await toolError(updateDraft(args, fixture.ctx, fixture.call))
  return { fixture, error }
}

describe("a change Substack refuses", () => {
  test("a 400 is an upstream error, not uncertain, with one request and no ledger", async () => {
    const refusal = new ToolError("upstream_error", "ann.substack.com/api/v1/drafts/7 answered with status 400.", {
      details: { reason: "status", status: 400 },
    })
    const { fixture, error } = await failed({
      put: () => {
        throw refusal
      },
    })
    expect(error).toBe(refusal)
    expect(fixture.puts()).toHaveLength(1)
    expect(fixture.call.requests).toEqual([PROFILE_URL, viewUrl(7)])
    expect(await outboxEntries(fixture)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
  })

  test("a failure that is not uncertain gets no look", async () => {
    const { fixture } = await failed({
      put: () => {
        throw failure("rate_limited", "substack", "slow down")
      },
    })
    expect(fixture.call.requests).toEqual([PROFILE_URL, viewUrl(7)])
  })
})

describe("a draft that may have been changed", () => {
  /** What the draft is after the failed request, by the look's outcome; the first read is always the draft as it was. */
  const AFTER = {
    unchanged: [existingDraft(), "the draft is as it was before"],
    applied: [undefined, "the draft now holds what was sent"],
    differs: [
      existingDraft({ draft_title: "Somebody else's title" }),
      "the draft differs from what it was and from what was sent",
    ],
    failed: [new Error("not readable"), "the draft could not be read afterwards"],
  } as const

  test.each(Object.entries(AFTER))(
    "a server error is uncertain, and one look (%s) is reported as a hint",
    async (look, [after, hint]) => {
      let reads = 0
      let current: unknown = existingDraft()
      const { fixture, error } = await failed({
        draft: () => {
          reads += 1
          if (reads > 1 && after instanceof Error) throw failure("upstream_error", "status", "refused", { status: 502 })
          return current
        },
        put: (request) => {
          current = after === undefined ? changedBy(request) : after
          return SERVER_ERROR()
        },
      })
      expect(error.code).toBe("uncertain")
      expect(error.details).toEqual({ reason: "status", status: 500, step: "update_draft", look, draft: 7 })
      expect(error.message).toContain("answered with status 500. The request may have been carried out.")
      expect(error.message).toContain("The draft may have been changed.")
      expect(error.message).toContain(`Hint only: ${hint}.`)
      expect(error.message).toContain("`substack_draft_read` `view`")
      expect(error.message).toContain("do not change it again before a person has looked")
      expect((error.cause as ToolError).code).toBe("uncertain")
      expect(fixture.puts()).toHaveLength(1)
      expect(fixture.call.requests).toEqual([PROFILE_URL, viewUrl(7), viewUrl(7)])
      expect(fixture.call.calls).toEqual([{ account: undefined, kind: "write" }])
      expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toMatchObject({
        writes: [
          {
            tool: "substack_draft_update",
            publication: "ann.substack.com",
            draft: 7,
            step: "update_draft",
            status: "uncertain",
          },
        ],
      })
      await expectNoText(error, fixture)
    },
  )

  test("a look at a reply that is no draft, or another one, is failed", async () => {
    for (const reply of [[], null, existingDraft({ id: 8 })]) {
      let reads = 0
      const { error } = await failed({ draft: () => (++reads > 1 ? reply : existingDraft()), put: SERVER_ERROR })
      expect(error.details).toMatchObject({ look: "failed" })
    }
  })

  test("a draft that holds what was sent in every field is applied, however the subtitle was stored", async () => {
    for (const subtitle of ["", null, undefined]) {
      let sent: unknown
      let reads = 0
      const { error } = await failed(
        {
          draft: () => (++reads > 1 ? { ...changedBy(sent as never), draft_subtitle: subtitle } : existingDraft()),
          put: (request) => {
            sent = request
            return SERVER_ERROR()
          },
        },
        { subtitle: "", audience: "only_paid" },
      )
      expect(error.details).toMatchObject({ look: "applied" })
    }
  })

  test("a draft that holds some of what was sent but not all of it differs", async () => {
    let reads = 0
    const { error } = await failed(
      {
        draft: () => (++reads > 1 ? existingDraft({ draft_title: TITLE }) : existingDraft()),
        put: SERVER_ERROR,
      },
      { subtitle: "Another sub" },
    )
    expect(error.details).toMatchObject({ look: "differs" })
  })

  test("the ledger stays with the step uncertain and the draft's id, and no image copy beside it", async () => {
    const fixture = await updateFixture({ put: SERVER_ERROR })
    const path = await fixture.tree.put(fixture.tree.allowed, "a.png", pngBytes(3, 4))
    await toolError(
      updateDraft(updateArgs({ markdown: `${OLD_MARKDOWN}\n![a](${path})\n` }), fixture.ctx, fixture.call),
    )
    expect(fixture.uploads()).toHaveLength(1)
    expect((await readUnsettledWrites(fixture.outbox.paths, NOW)).writes).toMatchObject([
      { tool: "substack_draft_update", draft: 7, step: "update_draft", status: "uncertain" },
    ])
    expect(await readdir(fixture.outbox.paths.outbox, { recursive: true })).toEqual([
      expect.stringMatching(/^[0-9a-f]{32}$/),
      expect.stringMatching(/^[0-9a-f]{32}\/ledger\.json$/),
    ])
  })

  test.each([[{}], [[]], [null], [{ id: "7" }], [{ id: 8 }], [{ id: 0 }]])(
    "a 2xx reply that is not the draft (%p) is uncertain, with the look",
    async (reply) => {
      const { fixture, error } = await failed({ put: () => reply })
      expect(error.code).toBe("uncertain")
      expect(error.details).toMatchObject({
        reason: "unexpected_reply",
        step: "update_draft",
        look: "unchanged",
        draft: 7,
      })
      expect(fixture.puts()).toHaveLength(1)
      expect((await readUnsettledWrites(fixture.outbox.paths, NOW)).writes).toMatchObject([
        { step: "update_draft", status: "uncertain" },
      ])
      await expectNoText(error, fixture)
    },
  )
})

describe("an abort", () => {
  test("during the change passes untouched and leaves the step as being sent", async () => {
    const aborted = Object.assign(new Error("aborted"), { name: "AbortError" })
    const fixture = await updateFixture({
      put: () => {
        throw aborted
      },
    })
    await expect(updateDraft(updateArgs(), fixture.ctx, fixture.call)).rejects.toBe(aborted)
    expect(fixture.call.requests).toEqual([PROFILE_URL, viewUrl(7)])
    expect((await readUnsettledWrites(fixture.outbox.paths, NOW + IN_PROGRESS_GRACE_MS)).writes).toMatchObject([
      { step: "update_draft", status: "unanswered", draft: 7 },
    ])
  })
})

describe("images that fail", () => {
  test("an upload that is uncertain is no write: upstream_error, no change sent and no ledger", async () => {
    const fixture = await updateFixture({ image: SERVER_ERROR })
    const path = await fixture.tree.put(fixture.tree.allowed, "a.png", pngBytes(3, 4))
    const markdown = `${OLD_MARKDOWN}\n![a](${path})\n\n${BODY}\n`
    const error = await toolError(updateDraft(updateArgs({ title: TITLE, markdown }), fixture.ctx, fixture.call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toEqual({ reason: "image_upload", image: path })
    expect(error.message).toContain("may or may not have reached Substack's image store")
    expect((error.cause as ToolError).code).toBe("uncertain")
    expect(fixture.puts()).toEqual([])
    expect(await outboxEntries(fixture)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
    await expectNoText(error, fixture)
  })

  test("any other failure of an upload passes through as it is, and no change is sent", async () => {
    const refusal = new ToolError("upstream_error", "refused", { details: { reason: "status", status: 400 } })
    const fixture = await updateFixture({
      image: () => {
        throw refusal
      },
    })
    const path = await fixture.tree.put(fixture.tree.allowed, "a.png", pngBytes(3, 4))
    await expect(
      updateDraft(updateArgs({ markdown: `${OLD_MARKDOWN}\n![a](${path})\n` }), fixture.ctx, fixture.call),
    ).rejects.toBe(refusal)
    expect(fixture.puts()).toEqual([])
    expect(await outboxEntries(fixture)).toEqual([])
  })
})
