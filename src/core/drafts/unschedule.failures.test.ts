import { afterEach, describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { doc, p, text } from "../document/builders.testing"
import { ToolError } from "../errors"
import type { FakeWrite } from "../substack/call.testing"
import { failure, uncertain } from "../substack/client-reply"
import { toolError } from "../substack/client.testing"
import { IN_PROGRESS_GRACE_MS, readUnsettledWrites } from "../substack/outbox-read"
import { NOW } from "../substack/pacing.testing"
import { BODY, TITLE, cleanUpCreate, outboxText } from "./create.testing"
import { viewUrl } from "./drafts.testing"
import {
  cancelledAnswers,
  releaseFixture,
  SCHEDULED_AT,
  UNSCHEDULE_READS,
  unscheduleArgs,
  type ReleaseFixture,
} from "./release.testing"
import { draftRevision } from "./revision"
import { unscheduleDraft } from "./unschedule-send"
import { existingDraft, outboxEntries, scheduledDraft } from "./update.testing"

afterEach(cleanUpCreate)

/** Substack's own `uncertain`: a server error on the request that cancels. */
const SERVER_ERROR = (): never => {
  throw uncertain("status", "ann.substack.com/api/v1/drafts/7/scheduled_release answered with status 500.", {
    status: 500,
  })
}

/** A scheduled draft with a title and a body no error, ledger or log may hold, and the revision that names it. */
const SECRET_DRAFT = scheduledDraft(SCHEDULED_AT, {
  draft_title: TITLE,
  draft_body: JSON.stringify(doc(p(text(BODY)))),
})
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

/** Cancels the secret draft's release; the draft is `after()` once the request was sent, and `unschedule` answers it. */
async function failed(unschedule: (request: FakeWrite) => unknown, after: () => unknown = () => SECRET_DRAFT) {
  const fixture = await releaseFixture(cancelledAnswers(after, unschedule, () => SECRET_DRAFT))
  const error = await toolError(
    unscheduleDraft(unscheduleArgs({ revision: SECRET_REVISION }), fixture.ctx, fixture.call),
  )
  return { fixture, error }
}

describe("a cancellation Substack refuses", () => {
  test("a 400 is an upstream error, not uncertain, with one request and no ledger", async () => {
    const refusal = new ToolError(
      "upstream_error",
      "ann.substack.com/api/v1/drafts/7/scheduled_release answered with status 400.",
      { details: { reason: "status", status: 400 } },
    )
    const { fixture, error } = await failed(() => {
      throw refusal
    })
    expect(error).toBe(refusal)
    expect(fixture.unschedules()).toHaveLength(1)
    expect(fixture.call.requests).toEqual(UNSCHEDULE_READS)
    expect(await outboxEntries(fixture)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
    await expectNoText(error, fixture)
  })

  test("a failure that is not uncertain gets no look", async () => {
    const { fixture } = await failed(() => {
      throw failure("rate_limited", "substack", "slow down")
    })
    expect(fixture.call.requests).toEqual(UNSCHEDULE_READS)
  })
})

describe("a release that may have been cancelled", () => {
  /** What the draft is after the failed request, by the look's outcome. */
  const AFTER = {
    cancelled: [() => existingDraft(), "the draft shows no release now"],
    scheduled: [() => SECRET_DRAFT, "the draft still shows a release"],
    failed: [
      () => {
        throw failure("upstream_error", "status", "refused", { status: 502 })
      },
      "the draft could not be read afterwards",
    ],
  } as const

  test.each(Object.entries(AFTER))(
    "a server error is uncertain, and one look (%s) is reported as a hint, with one DELETE",
    async (look, [after, hint]) => {
      const { fixture, error } = await failed(SERVER_ERROR, after)
      expect(error.code).toBe("uncertain")
      expect(error.details).toEqual({ reason: "status", status: 500, step: "unschedule", look, draft: 7 })
      expect(error.message).toContain("answered with status 500. The request may have been carried out.")
      expect(error.message).toContain("The release may have been cancelled.")
      expect(error.message).toContain(`Hint only: ${hint}.`)
      expect(error.message).toContain("`substack_draft_read` `view`")
      expect(error.message).toContain("do not cancel the release again before a person has looked")
      expect((error.cause as ToolError).code).toBe("uncertain")
      expect(fixture.unschedules()).toHaveLength(1)
      expect(fixture.call.requests).toEqual([...UNSCHEDULE_READS, viewUrl(7)])
      expect(fixture.call.calls).toEqual([{ account: undefined, kind: "write" }])
      expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toMatchObject({
        writes: [
          {
            tool: "substack_draft_unschedule",
            publication: "ann.substack.com",
            draft: 7,
            step: "unschedule",
            status: "uncertain",
          },
        ],
      })
      await expectNoText(error, fixture)
    },
  )

  test("a look at a reply that is no draft, or another one, is failed", async () => {
    for (const reply of [[], null, existingDraft({ id: 8 })]) {
      const { error } = await failed(SERVER_ERROR, () => reply)
      expect(error.details).toMatchObject({ look: "failed" })
    }
  })

  test.each([
    ["no release times", () => existingDraft({ is_published: true })],
    ["release times it still lists", () => scheduledDraft(SCHEDULED_AT, { is_published: true })],
  ])("a look at a draft that is published, with %s, is reported as published", async (_name, after) => {
    const { error } = await failed(SERVER_ERROR, after)
    expect(error.details).toMatchObject({ look: "published" })
    expect(error.message).toContain("Hint only: the draft is published now.")
  })

  test("the ledger stays, with nothing in the directory but the ledger", async () => {
    const { fixture } = await failed(SERVER_ERROR)
    expect(await readdir(fixture.outbox.paths.outbox, { recursive: true })).toEqual([
      expect.stringMatching(/^[0-9a-f]{32}$/),
      expect.stringMatching(/^[0-9a-f]{32}\/ledger\.json$/),
    ])
  })
})

describe("an abort", () => {
  test("during the cancellation passes untouched, gets no look and leaves the step as being sent", async () => {
    const aborted = Object.assign(new Error("aborted"), { name: "AbortError" })
    const fixture = await releaseFixture(
      cancelledAnswers(
        () => existingDraft(),
        () => {
          throw aborted
        },
      ),
    )
    await expect(unscheduleDraft(unscheduleArgs(), fixture.ctx, fixture.call)).rejects.toBe(aborted)
    expect(fixture.call.requests).toEqual(UNSCHEDULE_READS)
    expect((await readUnsettledWrites(fixture.outbox.paths, NOW + IN_PROGRESS_GRACE_MS)).writes).toMatchObject([
      { tool: "substack_draft_unschedule", step: "unschedule", status: "unanswered", draft: 7 },
    ])
  })
})
