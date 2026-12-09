import { afterEach, describe, expect, test } from "bun:test"
import type { ConfirmRequest } from "../tool"
import { cleanUpCreate } from "./create.testing"
import {
  ASKED_ISO,
  leaveUnsettled,
  releasedDraft,
  releaseFixture,
  scheduleArgs,
  scheduledAnswers,
  SUBSCRIBERS,
  SUMMARY_URL,
} from "./release.testing"
import { draftRevision } from "./revision"
import { substackDraftSchedule } from "./schedule"
import { confirmMessage } from "./schedule-facts"
import { resolveSchedule } from "./schedule-resolve"
import { DRAFT_SCHEDULE_ID } from "./schedule-schemas"
import { scheduleWithConsent } from "./schedule-send"
import { existingDraft, OLD_TITLE } from "./update.testing"

afterEach(cleanUpCreate)

const ENDING = "? The release can be cancelled before then."
const WHEN = "2026-03-05 09:30 +02:00 (2026-03-05 07:30 UTC)"
const IN_UTC = { at: "2026-03-05T07:30:00Z" }

/** The message the form is asked with for `args` against `answers`, and what the call did. */
async function asked(args = scheduleArgs(), answers: Parameters<typeof releaseFixture>[0] = {}, answer = true) {
  const fixture = await releaseFixture({ ...scheduledAnswers(() => releasedDraft()), ...answers })
  const requests: ConfirmRequest[] = []
  const ctx = {
    ...fixture.ctx,
    confirm: async (request: ConfirmRequest) => {
      requests.push(request)
      return answer
    },
  }
  const result = await scheduleWithConsent(substackDraftSchedule, args, ctx, fixture.call).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  )
  return { fixture, requests, result }
}

describe("the message of the tool's own form", () => {
  test("names the title, the draft, the host, the time as written and in UTC, whom it emails and that it can be cancelled, on one line", async () => {
    const { requests } = await asked()
    expect(requests).toEqual([
      {
        tool: "substack_draft_schedule",
        message: `Schedule "${OLD_TITLE}" (draft 7) on ann.substack.com for ${WHEN}, emailing ${SUBSCRIBERS} email subscribers at the release${ENDING}`,
      },
    ])
    expect(requests[0]?.message).not.toContain("\n")
  })

  test("says the time once when it is written in UTC", async () => {
    const { requests } = await asked(scheduleArgs(IN_UTC))
    expect(requests[0]?.message).toContain("for 2026-03-05 07:30 UTC, emailing")
  })

  test("says without an email when none is sent", async () => {
    const { requests } = await asked(scheduleArgs({ send_email: false }))
    expect(requests[0]?.message).toBe(
      `Schedule "${OLD_TITLE}" (draft 7) on ann.substack.com for ${WHEN}, without an email${ENDING}`,
    )
  })

  test("says every email subscriber when their number could not be read, and one subscriber in the singular", async () => {
    const unread = await asked(scheduleArgs(), { summary: () => ({}) })
    expect(unread.requests[0]?.message).toContain("emailing every email subscriber at the release?")
    const one = await asked(scheduleArgs(), { summary: () => ({ totalEmail: 1 }) })
    expect(one.requests[0]?.message).toContain("emailing 1 email subscriber at the release?")
  })

  test("says which audience narrows the number", async () => {
    const reply = existingDraft({ audience: "founding" })
    const { requests } = await asked(scheduleArgs({ revision: draftRevision(reply) }), { draft: () => reply })
    expect(requests[0]?.message).toContain(
      `emailing those of ${SUBSCRIBERS} email subscribers the audience founding reaches at the release?`,
    )
  })

  test("is one line even for a title that was written on several", async () => {
    const reply = existingDraft({ draft_title: "A title\nover two lines" })
    const { requests } = await asked(scheduleArgs({ revision: draftRevision(reply) }), { draft: () => reply })
    expect(requests[0]?.message).toContain('Schedule "A title over two lines" (draft 7)')
    expect(requests[0]?.message).not.toContain("\n")
  })

  test("is the one confirmMessage of a resolution", async () => {
    const fixture = await releaseFixture()
    const resolution = await resolveSchedule(scheduleArgs(), fixture.ctx, fixture.call)
    expect(confirmMessage(resolution)).toContain(`Schedule "${OLD_TITLE}" (draft 7)`)
  })
})

describe("a schedule that asks the person first", () => {
  test("is asked once, after one read and before the write call, and schedules on a yes", async () => {
    const { fixture, requests, result } = await asked()
    expect(requests).toHaveLength(1)
    expect(result).toMatchObject({ value: { at: ASKED_ISO, email_requested: true, shown: "as_asked" } })
    expect(fixture.call.calls).toEqual([
      { account: undefined, kind: "read" },
      { account: undefined, kind: "write" },
    ])
    expect(fixture.schedules()).toHaveLength(1)
  })

  test("is declined on a no, with nothing sent but the one read, and no ledger", async () => {
    const { fixture, requests, result } = await asked(scheduleArgs(), {}, false)
    expect(requests).toHaveLength(1)
    expect(result).toMatchObject({ error: { code: "declined" } })
    expect(fixture.call.calls).toEqual([{ account: undefined, kind: "read" }])
    expect(fixture.schedules()).toEqual([])
    expect(fixture.emailSettings()).toEqual([])
    expect(await fixture.outbox.outbox.unsettled()).toEqual([])
  })

  test("is declined on an answer that is not a plain yes", async () => {
    for (const answer of [null, "yes", 1, 0]) {
      const { fixture, result } = await asked(scheduleArgs(), {}, answer as unknown as boolean)
      expect(result).toMatchObject({ error: { code: "declined" } })
      expect(fixture.schedules()).toEqual([])
    }
  })

  test("an earlier call whose outcome is unknown stops nothing: the person is asked once and a yes schedules", async () => {
    const fixture = await releaseFixture()
    await leaveUnsettled(fixture, 1, { tool: DRAFT_SCHEDULE_ID, step: "schedule" })
    const requests: ConfirmRequest[] = []
    const confirm = async (request: ConfirmRequest): Promise<boolean> => {
      requests.push(request)
      return true
    }
    await scheduleWithConsent(substackDraftSchedule, scheduleArgs(), { ...fixture.ctx, confirm }, fixture.call)
    expect(requests).toHaveLength(1)
    expect(fixture.schedules()).toHaveLength(1)
  })

  test("a draft that is refused is never asked about", async () => {
    const { fixture, requests, result } = await asked(scheduleArgs(), {
      draft: () => existingDraft({ is_published: true }),
    })
    expect(requests).toEqual([])
    expect(result).toMatchObject({ error: { code: "invalid_argument", details: { reason: "published" } } })
    expect(fixture.schedules()).toEqual([])
  })

  test("a time that is refused is never asked about, and nothing is read", async () => {
    const { fixture, requests, result } = await asked(scheduleArgs({ at: "2026-03-05T09:30:00" }))
    expect(requests).toEqual([])
    expect(result).toMatchObject({ error: { code: "invalid_argument", details: { reason: "at_offset" } } })
    expect(fixture.call.calls).toEqual([])
  })

  test("without a form of its own the harness's approval stands: nothing is read for one, and it schedules", async () => {
    const fixture = await releaseFixture(scheduledAnswers(() => releasedDraft()))
    await scheduleWithConsent(substackDraftSchedule, scheduleArgs(), fixture.ctx, fixture.call)
    expect(fixture.call.calls).toEqual([{ account: undefined, kind: "write" }])
    expect(fixture.call.requests).not.toContain(SUMMARY_URL)
    expect(fixture.schedules()).toHaveLength(1)
  })

  test("a call that is refused after the yes still sends nothing", async () => {
    let reads = 0
    const { fixture, result } = await asked(scheduleArgs(), {
      draft: () => (++reads > 1 ? existingDraft({ draft_title: "Edited meanwhile" }) : existingDraft()),
    })
    expect(result).toMatchObject({ error: { code: "stale" } })
    expect(fixture.schedules()).toEqual([])
    expect(fixture.emailSettings()).toEqual([])
  })
})
