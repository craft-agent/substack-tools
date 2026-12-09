import { afterEach, describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { doc, p, text } from "../document/builders.testing"
import { ToolError } from "../errors"
import { failure, uncertain } from "../substack/client-reply"
import { toolError } from "../substack/client.testing"
import { IN_PROGRESS_GRACE_MS, readUnsettledWrites } from "../substack/outbox-read"
import { NOW } from "../substack/pacing.testing"
import { BODY, TITLE, cleanUpCreate, outboxText } from "./create.testing"
import { viewUrl } from "./drafts.testing"
import { publishDraft } from "./publish-send"
import { publishArgs, PUBLISH_READS, releaseFixture, type ReleaseAnswers, type ReleaseFixture } from "./release.testing"
import { draftRevision } from "./revision"
import { existingDraft, outboxEntries } from "./update.testing"

afterEach(cleanUpCreate)

/** Substack's own `uncertain`: a server error on the request that publishes. */
const SERVER_ERROR = (): never => {
  throw uncertain("status", "ann.substack.com/api/v1/drafts/7/publish answered with status 500.", { status: 500 })
}

/** A draft with a title and a body no error, ledger or log may hold, and the revision that names it. */
const SECRET_DRAFT = existingDraft({ draft_title: TITLE, draft_body: JSON.stringify(doc(p(text(BODY)))) })
const SECRET_REVISION = draftRevision(SECRET_DRAFT)

/** Checks that neither the message, the details nor anything in the outbox holds the title or the body. */
async function expectNoText(error: ToolError, fixture: ReleaseFixture): Promise<void> {
  const shown = JSON.stringify([error.message, error.details])
  const stored = await outboxText(fixture.outbox.paths).catch(() => "")
  for (const secret of [TITLE, BODY]) {
    expect(shown).not.toContain(secret)
    expect(stored).not.toContain(secret)
  }
}

/** Publishes the draft against `answers` and gives the error it fails with. */
async function failed(answers: ReleaseAnswers, parts: Record<string, unknown> = {}) {
  const fixture = await releaseFixture({ draft: () => SECRET_DRAFT, ...answers })
  const error = await toolError(
    publishDraft(publishArgs({ revision: SECRET_REVISION, ...parts }), fixture.ctx, fixture.call),
  )
  return { fixture, error }
}

describe("a publication Substack refuses", () => {
  test("a 400 is an upstream error, not uncertain, with one request and no ledger", async () => {
    const refusal = new ToolError(
      "upstream_error",
      "ann.substack.com/api/v1/drafts/7/publish answered with status 400.",
      {
        details: { reason: "status", status: 400 },
      },
    )
    const { fixture, error } = await failed({
      publish: () => {
        throw refusal
      },
    })
    expect(error).toBe(refusal)
    expect(fixture.publishes()).toHaveLength(1)
    expect(fixture.call.requests).toEqual(PUBLISH_READS)
    expect(await outboxEntries(fixture)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
    await expectNoText(error, fixture)
  })

  test("a failure that is not uncertain gets no look", async () => {
    const { fixture } = await failed({
      publish: () => {
        throw failure("rate_limited", "substack", "slow down")
      },
    })
    expect(fixture.call.requests).toEqual(PUBLISH_READS)
  })
})

describe("a draft that may have been published", () => {
  /** What the draft is after the failed request, by the look's outcome. */
  const AFTER = {
    published: [existingDraft({ is_published: true }), "the draft is published now"],
    unpublished: [existingDraft(), "the draft is not published"],
    failed: [new Error("not readable"), "the draft could not be read afterwards"],
  } as const

  test.each(Object.entries(AFTER))(
    "a server error is uncertain, and one look (%s) is reported as a hint, with one POST",
    async (look, [after, hint]) => {
      let published = false
      const { fixture, error } = await failed({
        draft: () => {
          if (published && after instanceof Error) throw failure("upstream_error", "status", "refused", { status: 502 })
          return published ? after : SECRET_DRAFT
        },
        publish: () => {
          published = true
          return SERVER_ERROR()
        },
      })
      expect(error.code).toBe("uncertain")
      expect(error.details).toEqual({ reason: "status", status: 500, step: "publish", look, draft: 7 })
      expect(error.message).toContain("answered with status 500. The request may have been carried out.")
      expect(error.message).toContain("The draft may have been published and emailed to subscribers.")
      expect(error.message).toContain(`Hint only: ${hint}.`)
      expect(error.message).toContain("`substack_publication_read` `published`")
      expect(error.message).toContain("do not publish the draft again before a person has looked")
      expect((error.cause as ToolError).code).toBe("uncertain")
      expect(fixture.publishes()).toHaveLength(1)
      expect(fixture.call.requests).toEqual([...PUBLISH_READS, viewUrl(7)])
      expect(fixture.call.calls).toEqual([{ account: undefined, kind: "write" }])
      expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toMatchObject({
        writes: [
          {
            tool: "substack_draft_publish",
            publication: "ann.substack.com",
            draft: 7,
            step: "publish",
            status: "uncertain",
          },
        ],
      })
      await expectNoText(error, fixture)
    },
  )

  test("a publication that asked for no email does not say it may have emailed", async () => {
    const { error } = await failed({ publish: SERVER_ERROR }, { send_email: false })
    expect(error.message).toContain("The draft may have been published.")
    expect(error.message).not.toContain("emailed")
  })

  test("a look at a reply that is no draft, or another one, is failed", async () => {
    for (const reply of [[], null, existingDraft({ id: 8, is_published: true })]) {
      let reads = 0
      const { error } = await failed({ draft: () => (++reads > 1 ? reply : SECRET_DRAFT), publish: SERVER_ERROR })
      expect(error.details).toMatchObject({ look: "failed" })
    }
  })

  test("a draft whose published flag is not true is unpublished", async () => {
    for (const flag of [false, null, "true", 1, undefined]) {
      let reads = 0
      const { error } = await failed({
        draft: () => (++reads > 1 ? existingDraft({ is_published: flag }) : SECRET_DRAFT),
        publish: SERVER_ERROR,
      })
      expect(error.details).toMatchObject({ look: "unpublished" })
    }
  })

  test.each([[[]], [null], ["ok"], [7]])(
    "a 2xx reply that is not an object (%p) is uncertain, with the look, and the ledger stays",
    async (reply) => {
      const { fixture, error } = await failed({ publish: () => reply })
      expect(error.code).toBe("uncertain")
      expect(error.details).toMatchObject({
        reason: "unexpected_reply",
        step: "publish",
        look: "unpublished",
        draft: 7,
      })
      expect(fixture.publishes()).toHaveLength(1)
      expect((await readUnsettledWrites(fixture.outbox.paths, NOW)).writes).toMatchObject([
        { step: "publish", status: "uncertain" },
      ])
      await expectNoText(error, fixture)
    },
  )

  test("the ledger stays, with nothing in the directory but the ledger", async () => {
    const { fixture } = await failed({ publish: SERVER_ERROR })
    expect(await readdir(fixture.outbox.paths.outbox, { recursive: true })).toEqual([
      expect.stringMatching(/^[0-9a-f]{32}$/),
      expect.stringMatching(/^[0-9a-f]{32}\/ledger\.json$/),
    ])
  })
})

describe("an abort", () => {
  test("during the publication passes untouched, gets no look and leaves the step as being sent", async () => {
    const aborted = Object.assign(new Error("aborted"), { name: "AbortError" })
    const fixture = await releaseFixture({
      publish: () => {
        throw aborted
      },
    })
    await expect(publishDraft(publishArgs(), fixture.ctx, fixture.call)).rejects.toBe(aborted)
    expect(fixture.call.requests).toEqual(PUBLISH_READS)
    expect((await readUnsettledWrites(fixture.outbox.paths, NOW + IN_PROGRESS_GRACE_MS)).writes).toMatchObject([
      { tool: "substack_draft_publish", step: "publish", status: "unanswered", draft: 7 },
    ])
  })
})
