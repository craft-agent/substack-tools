import { afterEach, describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { doc, p } from "../document/builders.testing"
import { PROFILE_URL } from "../substack/client"
import { toolError } from "../substack/client.testing"
import { LEDGER_FILE } from "../substack/outbox-ledger"
import { readUnsettledWrites } from "../substack/outbox-read"
import { listOutbox } from "../substack/outbox.testing"
import { NOW } from "../substack/pacing.testing"
import { cleanUpCreate } from "./create.testing"
import { viewUrl } from "./drafts.testing"
import {
  ASKED_ISO,
  ASKED_TRIGGER,
  releasedDraft,
  releaseFixture,
  scheduleArgs,
  scheduledAnswers,
  SCHEDULE_READS,
  SCHEDULE_URL,
  SET_EMAIL_URL,
  SUMMARY_URL,
  type ReleaseFixture,
} from "./release.testing"
import { draftRevision } from "./revision"
import { draftScheduleOutput } from "./schedule-schemas"
import { scheduleDraft } from "./schedule-send"
import { changedBy, existingDraft, outboxEntries, scheduledDraft } from "./update.testing"

afterEach(cleanUpCreate)

/** Checks that a refused call sent nothing that changes the account, opened no ledger and counts no write. */
async function expectNothingSent(fixture: ReleaseFixture): Promise<void> {
  expect(fixture.call.writes).toEqual([])
  const { result } = await fixture.call({ kind: "write" }, async (client) => client.report())
  expect(result.wrote).toBe(false)
  expect(await outboxEntries(fixture)).toEqual([])
  expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
}

/** The steps the ledger of the write in progress holds, as written. */
async function ledgerSteps(fixture: ReleaseFixture): Promise<unknown> {
  const [dir] = await listOutbox(fixture.outbox.paths)
  const ledger = JSON.parse(await readFile(join(fixture.outbox.paths.outbox, dir!, LEDGER_FILE), "utf8"))
  return { tool: ledger.tool, publication: ledger.publication, draft: ledger.draft, steps: ledger.steps }
}

/** A fixture whose draft shows no release until the release is made, and `after()` then. */
function releasing(after: () => unknown = () => releasedDraft()): Promise<ReleaseFixture> {
  return releaseFixture(scheduledAnswers(after))
}

describe("scheduling a draft", () => {
  test("sets the email setting to what is asked, then makes the release, each once, with exactly the bodies the reference sends", async () => {
    const fixture = await releasing(() => releasedDraft({ should_send_email: false }))
    await scheduleDraft(scheduleArgs({ send_email: false }), fixture.ctx, fixture.call)
    expect(fixture.call.writes.map(({ method, url }) => `${method} ${url.href}`)).toEqual([
      `PUT ${SET_EMAIL_URL}`,
      `POST ${SCHEDULE_URL}`,
    ])
    expect(fixture.call.writes.map(({ json }) => json)).toEqual([
      { should_send_email: false },
      { trigger_at: ASKED_TRIGGER },
    ])
    expect(fixture.call.writes.every(({ form }) => form === undefined)).toBe(true)
  })

  test.each([
    ["true, true asked: the setting is left alone", true, true, 0],
    ["false, false asked: the setting is left alone", false, false, 0],
    ["one Substack does not give, false asked: the setting is left alone", undefined, false, 0],
    ["one that is not a boolean, false asked: the setting is left alone", "yes", false, 0],
    ["null, false asked: the setting is left alone", null, false, 0],
    ["false, true asked: the setting is set", false, true, 1],
    ["null, true asked: the setting is set", null, true, 1],
    ["one that is not a boolean, true asked: the setting is set", "yes", true, 1],
    ["true, false asked: the setting is set", true, false, 1],
  ])("a draft whose email setting is %s", async (_name, setting, sendEmail, puts) => {
    const draft = existingDraft({ should_send_email: setting })
    const fixture = await releaseFixture({
      ...scheduledAnswers(
        () => releasedDraft(),
        () => null,
        () => draft,
      ),
    })
    await scheduleDraft(
      scheduleArgs({ revision: draftRevision(draft), send_email: sendEmail }),
      fixture.ctx,
      fixture.call,
    )
    expect(fixture.emailSettings()).toHaveLength(puts)
    expect(fixture.schedules()).toHaveLength(1)
  })

  test("is one call of the write kind: the profile, the draft, then the draft again after; no checks and no summary", async () => {
    const fixture = await releasing()
    await scheduleDraft(scheduleArgs({ account: "default", send_email: false }), fixture.ctx, fixture.call)
    expect(fixture.call.calls).toEqual([{ account: "default", kind: "write" }])
    expect(fixture.call.requests).toEqual([...SCHEDULE_READS, viewUrl(7)])
    expect(fixture.call.requests).not.toContain(SUMMARY_URL)
    expect(fixture.call.requests.some((url) => url.endsWith("/prepublish"))).toBe(false)
  })

  test("writes each step down before it is sent, and leaves nothing behind when it is done", async () => {
    const seen: unknown[] = []
    const fixture = await releaseFixture({
      ...scheduledAnswers(
        () => releasedDraft({ should_send_email: false }),
        async () => {
          seen.push(await ledgerSteps(fixture))
          return null
        },
      ),
      setEmail: async (request) => {
        seen.push(await ledgerSteps(fixture))
        return changedBy(request)
      },
    })
    await scheduleDraft(scheduleArgs({ send_email: false }), fixture.ctx, fixture.call)
    const ledger = { tool: "substack_draft_schedule", publication: "ann.substack.com", draft: 7 }
    expect(seen).toMatchObject([
      { ...ledger, steps: [{ step: "set_email", decisive: true, status: "sending" }] },
      {
        ...ledger,
        steps: [
          { step: "set_email", decisive: true, status: "done" },
          { step: "schedule", decisive: true, status: "sending" },
        ],
      },
    ])
    expect(await listOutbox(fixture.outbox.paths)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
  })

  test("with the setting as asked there is one step, and nothing behind it either", async () => {
    let seen: unknown
    const fixture = await releaseFixture({
      ...scheduledAnswers(
        () => releasedDraft(),
        async () => {
          seen = await ledgerSteps(fixture)
          return null
        },
      ),
    })
    await scheduleDraft(scheduleArgs(), fixture.ctx, fixture.call)
    expect(seen).toMatchObject({ steps: [{ step: "schedule", decisive: true, status: "sending" }] })
    expect(await listOutbox(fixture.outbox.paths)).toEqual([])
  })

  test.each([[null], [{}], [{ ok: true, id: 7 }], ["done"]])(
    "a reply of %p to the release is a success",
    async (reply) => {
      const fixture = await releaseFixture(
        scheduledAnswers(
          () => releasedDraft(),
          () => reply,
        ),
      )
      expect((await scheduleDraft(scheduleArgs(), fixture.ctx, fixture.call)).shown).toBe("as_asked")
      expect(fixture.schedules()).toHaveLength(1)
    },
  )
})

describe("what the draft shows after the schedule", () => {
  test.each([
    [true, "with an email to subscribers"],
    [false, "without an email"],
  ])("a release at the time asked with the email setting asked (%p) is `as_asked`", async (sendEmail, email) => {
    const fixture = await releasing(() => releasedDraft({ should_send_email: sendEmail }))
    const result = await scheduleDraft(scheduleArgs({ send_email: sendEmail }), fixture.ctx, fixture.call)
    expect(result).toMatchObject({
      account: "default",
      publication: { name: "Ann's Letter", host: "ann.substack.com", role: "admin" },
      draft: { id: 7, scheduled_for: ASKED_ISO, emails_on_release: sendEmail },
      at: ASKED_ISO,
      email_requested: sendEmail,
      shown: "as_asked",
    })
    expect(result.note).toBe(
      `The release is scheduled for ${ASKED_ISO}, as asked, ${email}. It can be cancelled with \`substack_draft_unschedule\` before then.`,
    )
    expect(draftScheduleOutput.safeParse(result).success).toBe(true)
  })

  test("a time Substack writes in another form is the same moment", async () => {
    const fixture = await releasing(() => scheduledDraft("2026-03-05T07:30:00+00:00"))
    expect((await scheduleDraft(scheduleArgs(), fixture.ctx, fixture.call)).shown).toBe("as_asked")
  })

  test("the result's `at` is the time asked for in UTC, whatever offset it was written with", async () => {
    const fixture = await releasing(() => releasedDraft())
    expect((await scheduleDraft(scheduleArgs({ at: "2026-03-05T16:30+09:00" }), fixture.ctx, fixture.call)).at).toBe(
      ASKED_ISO,
    )
    expect(fixture.schedules()[0]?.json).toEqual({ trigger_at: ASKED_TRIGGER })
  })

  test.each([
    ["no release", () => existingDraft(), "it shows no release"],
    [
      "a release at another time",
      () => scheduledDraft("2026-03-06T07:30:00.000Z"),
      "it shows a release at 2026-03-06T07:30:00.000Z, not at the time asked",
    ],
    [
      "several releases",
      () => existingDraft({ postSchedules: [{ trigger_at: ASKED_ISO }, { trigger_at: "2026-03-09T07:30:00.000Z" }] }),
      `it shows 2 releases, the first at ${ASKED_ISO}`,
    ],
    [
      "an email setting that is not the one asked",
      () => releasedDraft({ should_send_email: false }),
      "its email setting is off, where on was asked",
    ],
    [
      "an email setting that is not given",
      () => releasedDraft({ should_send_email: undefined }),
      "its email setting is not given, where on was asked",
    ],
  ])("%s is `differs`, with the draft as it shows and a note that says which", async (_name, after, said) => {
    const fixture = await releasing(after)
    const result = await scheduleDraft(scheduleArgs(), fixture.ctx, fixture.call)
    expect(result).toMatchObject({ draft: { id: 7 }, at: ASKED_ISO, email_requested: true, shown: "differs" })
    expect(result.note).toContain(`Substack took the schedule, but the draft does not show it as asked: ${said}`)
    expect(result.note).toContain("decides who is emailed at the release")
    expect(result.note).toContain("`substack_draft_read` `view`")
    expect(result.note).toContain("do not schedule it again")
    expect(draftScheduleOutput.safeParse(result).success).toBe(true)
    expect(fixture.schedules()).toHaveLength(1)
  })

  test("a release at another time and another email setting are both said", async () => {
    const fixture = await releasing(() => scheduledDraft("2026-03-06T07:30:00.000Z", { should_send_email: false }))
    const { note } = await scheduleDraft(scheduleArgs(), fixture.ctx, fixture.call)
    expect(note).toContain("not at the time asked; its email setting is off, where on was asked")
  })

  test.each([
    ["no release times", () => existingDraft({ is_published: true })],
    ["the release asked for", () => releasedDraft({ is_published: true })],
  ])("a draft that is published after, with %s, is `published`: it says so and to look", async (_name, after) => {
    const fixture = await releasing(after)
    const result = await scheduleDraft(scheduleArgs(), fixture.ctx, fixture.call)
    expect(result).toMatchObject({ draft: { id: 7 }, shown: "published" })
    expect(result.note).toContain("the draft is published")
    expect(result.note).toContain("`substack_draft_read` `view`")
    expect(draftScheduleOutput.safeParse(result).success).toBe(true)
  })

  test.each([
    [
      "a draft that cannot be read",
      () => {
        throw new Error("not readable")
      },
    ],
    ["a reply that is no draft", () => []],
    ["another draft", () => releasedDraft({ id: 8 })],
  ])("%s is `unread`, with no draft, and the schedule is not undone", async (_name, after) => {
    const fixture = await releasing(after)
    const result = await scheduleDraft(scheduleArgs(), fixture.ctx, fixture.call)
    expect(result).toMatchObject({ draft: null, at: ASKED_ISO, shown: "unread" })
    expect(result.note).toContain("Substack took the schedule")
    expect(result.note).toContain("could not be read afterwards")
    expect(draftScheduleOutput.safeParse(result).success).toBe(true)
    expect(fixture.schedules()).toHaveLength(1)
    expect(await listOutbox(fixture.outbox.paths)).toEqual([])
  })

  test("the draft is read once after, and the release is never made a second time", async () => {
    const fixture = await releasing(() => existingDraft())
    await scheduleDraft(scheduleArgs(), fixture.ctx, fixture.call)
    expect(fixture.call.requests.filter((url) => url === viewUrl(7))).toHaveLength(2)
    expect(fixture.schedules()).toHaveLength(1)
  })
})

describe("a schedule that is refused before anything is sent", () => {
  test.each([
    ["a draft that is published", existingDraft({ is_published: true }), "invalid_argument", "published"],
    ["a draft that has changed since it was read", existingDraft({ draft_title: "Edited" }), "stale", "revision"],
    ["a reply that is another draft", existingDraft({ id: 8 }), "upstream_error", "unexpected_reply"],
    ["a reply that is no draft", [], "upstream_error", "unexpected_reply"],
  ])("%s sends nothing, after the draft was read", async (_name, reply, code, reason) => {
    const fixture = await releaseFixture({ draft: () => reply })
    const error = await toolError(scheduleDraft(scheduleArgs(), fixture.ctx, fixture.call))
    expect([error.code, error.details?.reason]).toEqual([code, reason])
    expect(fixture.call.requests).toEqual([PROFILE_URL, viewUrl(7)])
    await expectNothingSent(fixture)
  })

  test.each([
    ["scheduled", scheduledDraft()],
    ["no_title", existingDraft({ draft_title: null })],
    ["no_text", existingDraft({ draft_body: JSON.stringify(doc(p())) })],
  ])("a draft that is %s sends nothing, whatever the email setting", async (reason, reply) => {
    for (const sendEmail of [true, false]) {
      const fixture = await releaseFixture({ draft: () => reply })
      const error = await toolError(
        scheduleDraft(
          scheduleArgs({ revision: draftRevision(reply), send_email: sendEmail }),
          fixture.ctx,
          fixture.call,
        ),
      )
      expect(error.code).toBe("invalid_argument")
      expect(error.details).toEqual({ reason })
      expect(fixture.call.requests).toEqual(SCHEDULE_READS)
      await expectNothingSent(fixture)
    }
  })

  test.each([
    ["a revision that is malformed", { revision: "xyz" }],
    ["a draft that is no id", { draft: "abc" }],
    ["a time with no offset", { at: "2026-03-05T09:30:00" }],
    ["a time that is too soon", { at: "2026-03-01T12:04:00Z" }],
    ["a time that is too far", { at: "2027-03-02T12:00:00Z" }],
  ])("%s refuses before the call is made", async (_name, parts) => {
    const fixture = await releaseFixture()
    const error = await toolError(scheduleDraft(scheduleArgs(parts), fixture.ctx, fixture.call))
    expect(error.code).toBe("invalid_argument")
    expect(fixture.call.calls).toEqual([])
  })

  test("a call without a runtime is an internal error before the call is made", async () => {
    const fixture = await releaseFixture()
    const error = await toolError(scheduleDraft(scheduleArgs(), { cwd: fixture.ctx.cwd }, fixture.call))
    expect(error.code).toBe("internal_error")
    expect(fixture.call.calls).toEqual([])
  })
})
