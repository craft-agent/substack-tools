import { afterEach, describe, expect, test } from "bun:test"
import type { ConfirmRequest } from "../tool"
import { cleanUpCreate } from "./create.testing"
import { confirmMessage } from "./publish-facts"
import { resolvePublish } from "./publish-resolve"
import { publishWithConsent } from "./publish-send"
import { substackDraftPublish } from "./publish"
import { leaveUnsettled, publishArgs, releaseFixture, SUBSCRIBERS, SUMMARY_URL } from "./release.testing"
import { draftRevision } from "./revision"
import { existingDraft, OLD_TITLE } from "./update.testing"

afterEach(cleanUpCreate)

const ENDING = "? This cannot be undone."

/** The message the form is asked with for `args` against `answers`, and what the call did. */
async function asked(args = publishArgs(), answers: Parameters<typeof releaseFixture>[0] = {}, answer = true) {
  const fixture = await releaseFixture(answers)
  const requests: ConfirmRequest[] = []
  const ctx = {
    ...fixture.ctx,
    confirm: async (request: ConfirmRequest) => {
      requests.push(request)
      return answer
    },
  }
  const result = await publishWithConsent(substackDraftPublish, args, ctx, fixture.call).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  )
  return { fixture, requests, result }
}

describe("the message of the tool's own form", () => {
  test("names the title, the draft, the host, whom it emails and that it cannot be undone, on one line", async () => {
    const { requests } = await asked()
    expect(requests).toEqual([
      {
        tool: "substack_draft_publish",
        message: `Publish "${OLD_TITLE}" (draft 7) on ann.substack.com now, emailing ${SUBSCRIBERS} email subscribers${ENDING}`,
      },
    ])
    expect(requests[0]?.message).not.toContain("\n")
  })

  test("says without an email when none is sent", async () => {
    const { requests } = await asked(publishArgs({ send_email: false }))
    expect(requests[0]?.message).toBe(
      `Publish "${OLD_TITLE}" (draft 7) on ann.substack.com now, without an email${ENDING}`,
    )
  })

  test("says every email subscriber when their number could not be read, and one subscriber in the singular", async () => {
    const unread = await asked(publishArgs(), { summary: () => ({}) })
    expect(unread.requests[0]?.message).toContain("now, emailing every email subscriber?")
    const one = await asked(publishArgs(), { summary: () => ({ totalEmail: 1 }) })
    expect(one.requests[0]?.message).toContain("now, emailing 1 email subscriber?")
  })

  test("says which audience narrows the number", async () => {
    const reply = existingDraft({ audience: "founding" })
    const { requests } = await asked(publishArgs({ revision: draftRevision(reply) }), { draft: () => reply })
    expect(requests[0]?.message).toContain(
      `now, emailing those of ${SUBSCRIBERS} email subscribers the audience founding reaches?`,
    )
  })

  test("is one line even for a title that was written on several", async () => {
    const reply = existingDraft({ draft_title: "A title\nover two lines" })
    const { requests } = await asked(publishArgs({ revision: draftRevision(reply) }), { draft: () => reply })
    expect(requests[0]?.message).toContain('Publish "A title over two lines" (draft 7)')
    expect(requests[0]?.message).not.toContain("\n")
  })

  test("is the one confirmMessage of a resolution", async () => {
    const fixture = await releaseFixture()
    const resolution = await resolvePublish(publishArgs(), fixture.ctx, fixture.call)
    expect(confirmMessage(resolution)).toContain(`Publish "${OLD_TITLE}" (draft 7)`)
  })
})

describe("a publication that asks the person first", () => {
  test("is asked once, after one read and before the write call, and publishes on a yes", async () => {
    const { fixture, requests, result } = await asked()
    expect(requests).toHaveLength(1)
    expect(result).toMatchObject({ value: { post: { id: 7 }, email_requested: true } })
    expect(fixture.call.calls).toEqual([
      { account: undefined, kind: "read" },
      { account: undefined, kind: "write" },
    ])
    expect(fixture.publishes()).toHaveLength(1)
  })

  test("is declined on a no, with nothing sent but the one read, and no ledger", async () => {
    const { fixture, requests, result } = await asked(publishArgs(), {}, false)
    expect(requests).toHaveLength(1)
    expect(result).toMatchObject({ error: { code: "declined" } })
    expect(fixture.call.calls).toEqual([{ account: undefined, kind: "read" }])
    expect(fixture.publishes()).toEqual([])
    expect(await fixture.outbox.outbox.unsettled()).toEqual([])
  })

  test("is declined on an answer that is not a plain yes", async () => {
    for (const answer of [null, "yes", 1, 0]) {
      const { fixture, result } = await asked(publishArgs(), {}, answer as unknown as boolean)
      expect(result).toMatchObject({ error: { code: "declined" } })
      expect(fixture.publishes()).toEqual([])
    }
  })

  test("an earlier call whose outcome is unknown stops nothing: the person is asked once and a yes publishes", async () => {
    const fixture = await releaseFixture()
    await leaveUnsettled(fixture, 1)
    const requests: ConfirmRequest[] = []
    const confirm = async (request: ConfirmRequest): Promise<boolean> => {
      requests.push(request)
      return true
    }
    await publishWithConsent(substackDraftPublish, publishArgs(), { ...fixture.ctx, confirm }, fixture.call)
    expect(requests).toHaveLength(1)
    expect(fixture.publishes()).toHaveLength(1)
  })

  test("a draft that is refused is never asked about", async () => {
    const { fixture, requests, result } = await asked(publishArgs(), {
      draft: () => existingDraft({ is_published: true }),
    })
    expect(requests).toEqual([])
    expect(result).toMatchObject({ error: { code: "invalid_argument", details: { reason: "published" } } })
    expect(fixture.publishes()).toEqual([])
  })

  test("without a form of its own the harness's approval stands: nothing is read for one, and it publishes", async () => {
    const fixture = await releaseFixture()
    await publishWithConsent(substackDraftPublish, publishArgs(), fixture.ctx, fixture.call)
    expect(fixture.call.calls).toEqual([{ account: undefined, kind: "write" }])
    expect(fixture.call.requests).not.toContain(SUMMARY_URL)
    expect(fixture.publishes()).toHaveLength(1)
  })

  test("a call that is refused after the yes still sends nothing", async () => {
    let reads = 0
    const { fixture, result } = await asked(publishArgs(), {
      draft: () => (++reads > 1 ? existingDraft({ draft_title: "Edited meanwhile" }) : existingDraft()),
    })
    expect(result).toMatchObject({ error: { code: "stale" } })
    expect(fixture.publishes()).toEqual([])
  })
})
