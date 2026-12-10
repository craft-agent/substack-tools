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
import { MIN_AHEAD_MS } from "./release-time"
import {
  ASKED_ISO,
  releasedDraft,
  releaseFixture,
  scheduleArgs,
  SCHEDULE_READS,
  type ReleaseAnswers,
  type ReleaseFixture,
} from "./release.testing"
import { draftRevision } from "./revision"
import { scheduleDraft } from "./schedule-send"
import { existingDraft, outboxEntries, scheduledDraft } from "./update.testing"

afterEach(cleanUpCreate)

/** Substack's own `uncertain`: a server error on the request to `path`. */
function serverError(path: string): () => never {
  return () => {
    throw uncertain("status", `ann.substack.com/api/v1/drafts/7${path} answered with status 500.`, { status: 500 })
  }
}

/** A refusal as the client throws it: Substack answered 400. */
function refusal400(path: string): ToolError {
  return new ToolError("upstream_error", `ann.substack.com/api/v1/drafts/7${path} answered with status 400.`, {
    details: { reason: "status", status: 400 },
  })
}

/** A draft with a title and a body no error, ledger or log may hold, that emails when it is released, and the revision that names it. */
const SECRET_DRAFT = existingDraft({
  draft_title: TITLE,
  draft_body: JSON.stringify(doc(p(text(BODY)))),
  should_send_email: true,
})
const SECRET_REVISION = draftRevision(SECRET_DRAFT)

/** The secret draft at the first read, and `after()` at each read that follows: the look. */
function readsThen(after: () => unknown): () => unknown {
  let reads = 0
  return () => (++reads === 1 ? SECRET_DRAFT : after())
}

/** Checks that neither the message, the details nor anything in the outbox holds the title or the body. */
async function expectNoText(error: ToolError, fixture: ReleaseFixture): Promise<void> {
  const shown = JSON.stringify([error.message, error.details])
  const stored = await outboxText(fixture.outbox.paths).catch(() => "")
  for (const secret of [TITLE, BODY]) {
    expect(shown).not.toContain(secret)
    expect(stored).not.toContain(secret)
  }
}

/** Schedules the secret draft as `parts` say (an email is asked for, so there is no request for the setting, unless they say otherwise). */
async function failed(answers: ReleaseAnswers, parts: Record<string, unknown> = {}) {
  const fixture = await releaseFixture(answers)
  const error = await toolError(
    scheduleDraft(scheduleArgs({ revision: SECRET_REVISION, ...parts }), fixture.ctx, fixture.call),
  )
  return { fixture, error }
}

/** What the draft shows at the look, by the look's outcome: what it is reported as, the setting the draft showed, and the hint. */
const LOOKS = {
  not_scheduled: [() => existingDraft(), true, "the draft shows no release."],
  scheduled: [() => releasedDraft(), true, "the draft shows one release, at the time asked."],
  scheduled_off: [
    () => releasedDraft({ should_send_email: false }),
    false,
    "the draft shows one release, at the time asked.",
  ],
  differs: [
    () => scheduledDraft("2026-03-06T07:30:00.000Z"),
    true,
    "the draft shows a release at another time, or several releases.",
  ],
  published: [() => existingDraft({ is_published: true }), true, "the draft is published now."],
  failed: [
    () => {
      throw failure("upstream_error", "status", "refused", { status: 502 })
    },
    null,
    "the draft could not be read afterwards.",
  ],
} as const

/** The look a row of `LOOKS` is reported as. */
const lookName = (row: string): string => (row === "scheduled_off" ? "scheduled" : row)

describe("a draft whose email setting Substack refuses to change", () => {
  test("a 400 is an upstream error, not uncertain, with no release asked for, no look and no ledger", async () => {
    const error400 = refusal400("")
    const { fixture, error } = await failed(
      {
        draft: () => SECRET_DRAFT,
        setEmail: () => {
          throw error400
        },
      },
      { send_email: false },
    )
    expect(error).toBe(error400)
    expect(fixture.emailSettings()).toHaveLength(1)
    expect(fixture.schedules()).toEqual([])
    expect(fixture.call.requests).toEqual(SCHEDULE_READS)
    expect(await outboxEntries(fixture)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
    await expectNoText(error, fixture)
  })

  test.each(Object.entries(LOOKS))(
    "a server error is uncertain, sends no release, and one look (%s) is reported as a hint",
    async (row, [after, setting, hint]) => {
      const { fixture, error } = await failed(
        { draft: readsThen(after), setEmail: serverError("") },
        { send_email: false },
      )
      expect(error.code).toBe("uncertain")
      expect(error.details).toEqual({
        reason: "status",
        status: 500,
        step: "set_email",
        look: lookName(row),
        draft: 7,
        emails_on_release: setting,
      })
      expect(error.message).toContain("answered with status 500. The request may have been carried out.")
      expect(error.message).toContain("The draft's email setting may have been changed, and no release was requested.")
      expect(error.message).toContain(`Hint only: ${hint}`)
      expect(error.message).toContain("`substack_draft_read` `view`")
      expect(error.message).toContain("do not schedule it again before a person has looked")
      expect((error.cause as ToolError).code).toBe("uncertain")
      expect(fixture.schedules()).toEqual([])
      expect(fixture.call.requests).toEqual([...SCHEDULE_READS, viewUrl(7)])
      expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toMatchObject({
        writes: [{ tool: "substack_draft_schedule", draft: 7, step: "set_email", status: "uncertain" }],
      })
      await expectNoText(error, fixture)
    },
  )

  test.each([[[]], [null], [{ id: 8 }], ["ok"]])(
    "a reply that is not the draft (%p) is uncertain too, with no release",
    async (reply) => {
      const { fixture, error } = await failed(
        { draft: readsThen(() => SECRET_DRAFT), setEmail: () => reply },
        { send_email: false },
      )
      expect(error.code).toBe("uncertain")
      expect(error.details).toMatchObject({ reason: "unexpected_reply", step: "set_email", draft: 7 })
      expect(fixture.schedules()).toEqual([])
    },
  )
})

describe("a release Substack refuses", () => {
  test("a 400 with the setting as asked is an upstream error as it is, with one request and no ledger", async () => {
    const error400 = refusal400("/scheduled_release")
    const { fixture, error } = await failed({
      draft: () => SECRET_DRAFT,
      schedule: () => {
        throw error400
      },
    })
    expect(error).toBe(error400)
    expect(fixture.emailSettings()).toEqual([])
    expect(fixture.schedules()).toHaveLength(1)
    expect(fixture.call.requests).toEqual(SCHEDULE_READS)
    expect(await outboxEntries(fixture)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
    await expectNoText(error, fixture)
  })

  test.each([
    [false, "off"],
    [true, "on"],
  ])(
    "a 400 after the setting was changed (to %p) says so, keeps its code and is not rolled back",
    async (sendEmail, word) => {
      const draft = existingDraft({
        draft_title: TITLE,
        draft_body: JSON.stringify(doc(p(text(BODY)))),
        should_send_email: !sendEmail,
      })
      const error400 = refusal400("/scheduled_release")
      const { fixture, error } = await failed(
        {
          draft: () => draft,
          schedule: () => {
            throw error400
          },
        },
        { revision: draftRevision(draft), send_email: sendEmail },
      )
      expect(error.code).toBe("upstream_error")
      expect(error.message).toBe(
        `${error400.message} The draft's email setting was changed to ${word} before the release was refused, and was not changed back.`,
      )
      expect(error.details).toEqual({ reason: "status", status: 400, step: "schedule", email_setting_changed: true })
      expect(error.cause).toBe(error400)
      expect(fixture.emailSettings()).toHaveLength(1)
      expect(fixture.schedules()).toHaveLength(1)
      expect(fixture.call.requests).toEqual(SCHEDULE_READS)
      expect(await outboxEntries(fixture)).toEqual([])
      expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
      await expectNoText(error, fixture)
    },
  )

  test("a request to confirm the person after the setting was changed keeps its code and says so, with no ledger", async () => {
    const refused = failure(
      "unauthenticated",
      "reauthentication",
      "ann.substack.com/api/v1/drafts/7/scheduled_release was refused: Substack asks the person to confirm that it is them, with a code it emails or an authenticator app shows, before it does this.",
      { status: 403 },
    )
    const { fixture, error } = await failed(
      {
        draft: () => SECRET_DRAFT,
        schedule: () => {
          throw refused
        },
      },
      { send_email: false },
    )
    expect(error.code).toBe("unauthenticated")
    expect(error.details).toMatchObject({ reason: "reauthentication", step: "schedule", email_setting_changed: true })
    expect(error.message).toContain("The draft's email setting was changed to off before the release was refused")
    expect(fixture.emailSettings()).toHaveLength(1)
    expect(fixture.schedules()).toHaveLength(1)
    expect(fixture.call.requests).toEqual(SCHEDULE_READS)
    expect(await outboxEntries(fixture)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
    await expectNoText(error, fixture)
  })

  test("another code is kept as well, and a failure that is not uncertain gets no look", async () => {
    const { fixture, error } = await failed(
      {
        draft: () => SECRET_DRAFT,
        schedule: () => {
          throw failure("rate_limited", "substack", "slow down")
        },
      },
      { send_email: false },
    )
    expect(error.code).toBe("rate_limited")
    expect(error.details).toMatchObject({ email_setting_changed: true, step: "schedule" })
    expect(fixture.call.requests).toEqual(SCHEDULE_READS)
  })
})

describe("a release that may have been made", () => {
  test.each(Object.entries(LOOKS).flatMap(([row, look]) => [[row, look, true] as const, [row, look, false] as const]))(
    "a server error is uncertain, and one look (%s, send_email %p) is reported as a hint, with one POST and the ledger left",
    async (row, [after, setting, hint], sendEmail) => {
      const { fixture, error } = await failed(
        { draft: readsThen(after), schedule: serverError("/scheduled_release") },
        { send_email: sendEmail },
      )
      expect(error.code).toBe("uncertain")
      expect(error.details).toEqual({
        reason: "status",
        status: 500,
        step: "schedule",
        look: lookName(row),
        draft: 7,
        emails_on_release: setting,
      })
      expect(error.message).toContain("The draft may have been scheduled.")
      expect(error.message).toContain(`Hint only: ${hint}`)
      expect(error.message).toContain("`substack_draft_read` `view`")
      expect(error.message).toContain("do not schedule it again before a person has looked")
      expect((error.cause as ToolError).code).toBe("uncertain")
      expect(fixture.schedules()).toHaveLength(1)
      expect(fixture.emailSettings()).toHaveLength(sendEmail ? 0 : 1)
      expect(fixture.call.requests).toEqual([...SCHEDULE_READS, viewUrl(7)])
      expect(fixture.call.calls).toEqual([{ account: undefined, kind: "write" }])
      expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toMatchObject({
        writes: [{ tool: "substack_draft_schedule", draft: 7, step: "schedule", status: "uncertain" }],
      })
      await expectNoText(error, fixture)
    },
  )

  test("a look at a reply that is no draft, or another one, is failed", async () => {
    for (const reply of [[], null, existingDraft({ id: 8 })]) {
      const { error } = await failed({ draft: readsThen(() => reply), schedule: serverError("/scheduled_release") })
      expect(error.details).toMatchObject({ look: "failed", emails_on_release: null })
    }
  })

  test("the ledger stays, with nothing in the directory but the ledger", async () => {
    const { fixture } = await failed({
      draft: readsThen(() => releasedDraft()),
      schedule: serverError("/scheduled_release"),
    })
    expect(await readdir(fixture.outbox.paths.outbox, { recursive: true })).toEqual([
      expect.stringMatching(/^[0-9a-f]{32}$/),
      expect.stringMatching(/^[0-9a-f]{32}\/ledger\.json$/),
    ])
  })
})

describe("an abort", () => {
  const aborted = Object.assign(new Error("aborted"), { name: "AbortError" })
  const abort = (_request: FakeWrite): never => {
    throw aborted
  }

  test("during the email setting passes untouched, gets no look, sends no release and leaves the step as being sent", async () => {
    const fixture = await releaseFixture({ draft: () => SECRET_DRAFT, setEmail: abort })
    const call = scheduleDraft(
      scheduleArgs({ revision: SECRET_REVISION, send_email: false }),
      fixture.ctx,
      fixture.call,
    )
    await expect(call).rejects.toBe(aborted)
    expect(fixture.call.requests).toEqual(SCHEDULE_READS)
    expect(fixture.schedules()).toEqual([])
    expect((await readUnsettledWrites(fixture.outbox.paths, NOW + IN_PROGRESS_GRACE_MS)).writes).toMatchObject([
      { tool: "substack_draft_schedule", step: "set_email", status: "unanswered", draft: 7 },
    ])
  })

  test("during the release passes untouched, even after the setting was changed, gets no look and leaves the step as being sent", async () => {
    const fixture = await releaseFixture({ draft: () => SECRET_DRAFT, schedule: abort })
    const call = scheduleDraft(
      scheduleArgs({ revision: SECRET_REVISION, send_email: false }),
      fixture.ctx,
      fixture.call,
    )
    await expect(call).rejects.toBe(aborted)
    expect(fixture.call.requests).toEqual(SCHEDULE_READS)
    expect(fixture.emailSettings()).toHaveLength(1)
    expect((await readUnsettledWrites(fixture.outbox.paths, NOW + IN_PROGRESS_GRACE_MS)).writes).toMatchObject([
      { tool: "substack_draft_schedule", step: "schedule", status: "unanswered", draft: 7 },
    ])
  })
})

describe("a time that has become too soon by the time the write runs", () => {
  test("sends nothing, opens no ledger and counts no write, though the plan at the start passed", async () => {
    const fixture = await releaseFixture({ draft: () => existingDraft() })
    const edge = Date.parse(ASKED_ISO)
    let reads = 0
    const runtime = { ...fixture.ctx.runtime!, now: () => (++reads === 1 ? NOW : edge - MIN_AHEAD_MS + 1) }
    const error = await toolError(scheduleDraft(scheduleArgs(), { ...fixture.ctx, runtime }, fixture.call))
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "at_too_soon" })
    expect(fixture.call.requests).toEqual(SCHEDULE_READS)
    expect(fixture.call.writes).toEqual([])
    expect((await fixture.call({ kind: "write" }, async (client) => client.report())).result.wrote).toBe(false)
    expect(await outboxEntries(fixture)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
  })
})
