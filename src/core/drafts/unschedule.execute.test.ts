import { afterEach, describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { FakeWrite } from "../substack/call.testing"
import { PROFILE_URL } from "../substack/client"
import { toolError } from "../substack/client.testing"
import { LEDGER_FILE } from "../substack/outbox-ledger"
import { readUnsettledWrites } from "../substack/outbox-read"
import { listOutbox } from "../substack/outbox.testing"
import { NOW } from "../substack/pacing.testing"
import { cleanUpCreate } from "./create.testing"
import { viewUrl } from "./drafts.testing"
import {
  cancelledAnswers,
  releaseFixture,
  SCHEDULED_AT,
  UNSCHEDULE_READS,
  UNSCHEDULE_URL,
  unscheduleArgs,
  type ReleaseFixture,
} from "./release.testing"
import { draftRevision } from "./revision"
import { draftUnscheduleOutput } from "./unschedule-schemas"
import { unscheduleDraft } from "./unschedule-send"
import { existingDraft, OLD_REVISION, outboxEntries, scheduledDraft } from "./update.testing"

afterEach(cleanUpCreate)

/** Checks that a refused call sent nothing that changes the account, opened no ledger and counts no write. */
async function expectNothingSent(fixture: ReleaseFixture): Promise<void> {
  expect(fixture.call.writes).toEqual([])
  const { result } = await fixture.call({ kind: "write" }, async (client) => client.report())
  expect(result.wrote).toBe(false)
  expect(await outboxEntries(fixture)).toEqual([])
  expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
}

/** A fixture whose draft is scheduled until the cancellation is sent, and is `existingDraft()` after it. */
function cancelling(reply?: (request: FakeWrite) => unknown): Promise<ReleaseFixture> {
  return releaseFixture(cancelledAnswers(() => existingDraft(), reply))
}

describe("cancelling a release", () => {
  test("sends one DELETE to the draft's scheduled release, with no body", async () => {
    const fixture = await cancelling()
    await unscheduleDraft(unscheduleArgs(), fixture.ctx, fixture.call)
    expect(fixture.call.writes).toHaveLength(1)
    const [write] = fixture.unschedules()
    expect(write?.method).toBe("DELETE")
    expect(write?.url.href).toBe(UNSCHEDULE_URL)
    expect(write?.json).toBeUndefined()
    expect(write?.form).toBeUndefined()
  })

  test("is one call of the write kind: the profile, the draft, the cancellation, then one read of the draft", async () => {
    const fixture = await cancelling()
    await unscheduleDraft(unscheduleArgs({ account: "default" }), fixture.ctx, fixture.call)
    expect(fixture.call.calls).toEqual([{ account: "default", kind: "write" }])
    expect(fixture.call.requests).toEqual([PROFILE_URL, viewUrl(7), viewUrl(7)])
    expect(fixture.call.writes.map((write) => `${write.method} ${write.url.pathname}`)).toEqual([
      "DELETE /api/v1/drafts/7/scheduled_release",
    ])
  })

  test("asks for neither Substack's own checks nor the dashboard's summary", async () => {
    const fixture = await cancelling()
    await unscheduleDraft(unscheduleArgs(), fixture.ctx, fixture.call)
    expect(fixture.call.requests.some((url) => url.endsWith("/prepublish") || url.endsWith("/summary"))).toBe(false)
  })

  test("its result names the account, the publication, the draft as read after, the times held before and that the release is gone", async () => {
    const fixture = await cancelling()
    const result = await unscheduleDraft(unscheduleArgs(), fixture.ctx, fixture.call)
    expect(result).toMatchObject({
      account: "default",
      publication: { name: "Ann's Letter", host: "ann.substack.com", role: "admin" },
      draft: { id: 7, title: "Old title 9137", scheduled_for: null },
      cancelled: [SCHEDULED_AT],
      shown: "cancelled",
      note: "The release is cancelled and the draft is a private draft again; nothing was published or emailed.",
    })
    expect(draftUnscheduleOutput.safeParse(result).success).toBe(true)
  })

  test("lists every release time the draft held before, sorted", async () => {
    const held = existingDraft({
      postSchedules: [{ trigger_at: "2026-12-21T08:00:00.000Z" }, { trigger_at: SCHEDULED_AT }],
    })
    const fixture = await releaseFixture(
      cancelledAnswers(
        () => existingDraft(),
        () => null,
        () => held,
      ),
    )
    const result = await unscheduleDraft(unscheduleArgs({ revision: draftRevision(held) }), fixture.ctx, fixture.call)
    expect(result.cancelled).toEqual([SCHEDULED_AT, "2026-12-21T08:00:00.000Z"])
  })

  test("writes the step down with the tool, the publication and the draft before it is sent, and leaves nothing behind when it is done", async () => {
    let seen: unknown
    const fixture = await cancelling(async () => {
      const [dir] = await listOutbox(fixture.outbox.paths)
      seen = JSON.parse(await readFile(join(fixture.outbox.paths.outbox, dir!, LEDGER_FILE), "utf8"))
      return null
    })
    await unscheduleDraft(unscheduleArgs(), fixture.ctx, fixture.call)
    expect(seen).toMatchObject({
      tool: "substack_draft_unschedule",
      publication: "ann.substack.com",
      draft: 7,
      steps: [{ step: "unschedule", decisive: true, status: "sending" }],
    })
    expect(await listOutbox(fixture.outbox.paths)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
  })

  test.each([[null], [{}], [{ ok: true, id: 7 }]])("a reply of %p is a success", async (reply) => {
    const fixture = await cancelling(() => reply)
    const result = await unscheduleDraft(unscheduleArgs(), fixture.ctx, fixture.call)
    expect(result.shown).toBe("cancelled")
    expect(fixture.unschedules()).toHaveLength(1)
  })
})

describe("what the draft shows after the cancellation", () => {
  test("a release that is still there is `still_scheduled`, with the draft as it shows and a note to read it and decide", async () => {
    const fixture = await releaseFixture(cancelledAnswers(() => scheduledDraft(SCHEDULED_AT)))
    const result = await unscheduleDraft(unscheduleArgs(), fixture.ctx, fixture.call)
    expect(result).toMatchObject({
      draft: { id: 7, scheduled_for: SCHEDULED_AT },
      cancelled: [SCHEDULED_AT],
      shown: "still_scheduled",
    })
    expect(result.note).toContain("the draft still shows a release")
    expect(result.note).toContain("`substack_draft_read` `view`")
    expect(result.note).toContain("do not cancel it again")
    expect(draftUnscheduleOutput.safeParse(result).success).toBe(true)
    expect(fixture.unschedules()).toHaveLength(1)
  })

  test.each([
    ["no release times", () => existingDraft({ is_published: true })],
    ["release times it still lists", () => scheduledDraft(SCHEDULED_AT, { is_published: true })],
  ])("a draft that is published after, with %s, is `published`: it says so and to look", async (_name, after) => {
    const fixture = await releaseFixture(cancelledAnswers(after))
    const result = await unscheduleDraft(unscheduleArgs(), fixture.ctx, fixture.call)
    expect(result).toMatchObject({ draft: { id: 7 }, cancelled: [SCHEDULED_AT], shown: "published" })
    expect(result.note).toContain("the draft is published")
    expect(result.note).toContain("`substack_draft_read` `view`")
    expect(draftUnscheduleOutput.safeParse(result).success).toBe(true)
  })

  test.each([
    [
      "a draft that cannot be read",
      () => {
        throw new Error("not readable")
      },
    ],
    ["a reply that is no draft", () => []],
    ["another draft", () => existingDraft({ id: 8 })],
  ])("%s is `unread`, with no draft, and the cancellation is not undone", async (_name, after) => {
    const fixture = await releaseFixture(cancelledAnswers(after))
    const result = await unscheduleDraft(unscheduleArgs(), fixture.ctx, fixture.call)
    expect(result).toMatchObject({ draft: null, cancelled: [SCHEDULED_AT], shown: "unread" })
    expect(result.note).toContain("Substack took the cancellation")
    expect(result.note).toContain("could not be read afterwards")
    expect(draftUnscheduleOutput.safeParse(result).success).toBe(true)
    expect(fixture.unschedules()).toHaveLength(1)
    expect(await listOutbox(fixture.outbox.paths)).toEqual([])
  })

  test("is read once, and never a second cancellation", async () => {
    const fixture = await releaseFixture(cancelledAnswers(() => scheduledDraft(SCHEDULED_AT)))
    await unscheduleDraft(unscheduleArgs(), fixture.ctx, fixture.call)
    expect(fixture.call.requests.filter((url) => url === viewUrl(7))).toHaveLength(2)
    expect(fixture.unschedules()).toHaveLength(1)
  })
})

describe("a cancellation that is refused before anything is sent", () => {
  test.each([
    ["a draft that is published", existingDraft({ is_published: true }), "invalid_argument", "published"],
    [
      "a draft that has changed since it was read",
      scheduledDraft(SCHEDULED_AT, { draft_title: "x" }),
      "stale",
      "revision",
    ],
    ["a reply that is another draft", scheduledDraft(SCHEDULED_AT, { id: 8 }), "upstream_error", "unexpected_reply"],
    ["a reply that is no draft", [], "upstream_error", "unexpected_reply"],
  ])("%s sends nothing, after the draft was read", async (_name, reply, code, reason) => {
    const fixture = await releaseFixture({ draft: () => reply })
    const error = await toolError(unscheduleDraft(unscheduleArgs(), fixture.ctx, fixture.call))
    expect([error.code, error.details?.reason]).toEqual([code, reason])
    expect(fixture.call.requests).toEqual(UNSCHEDULE_READS)
    await expectNothingSent(fixture)
  })

  test("a draft with no release sends nothing: there is nothing to cancel", async () => {
    const fixture = await releaseFixture()
    const error = await toolError(
      unscheduleDraft(unscheduleArgs({ revision: OLD_REVISION }), fixture.ctx, fixture.call),
    )
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "not_scheduled" })
    expect(fixture.call.requests).toEqual(UNSCHEDULE_READS)
    await expectNothingSent(fixture)
  })

  test("a published draft with no release is refused as published, before it is found not to be scheduled", async () => {
    const fixture = await releaseFixture({ draft: () => existingDraft({ is_published: true }) })
    const error = await toolError(
      unscheduleDraft(unscheduleArgs({ revision: OLD_REVISION }), fixture.ctx, fixture.call),
    )
    expect(error.details).toEqual({ reason: "published" })
    await expectNothingSent(fixture)
  })

  test("a draft that was never scheduled and has changed is stale, not `not_scheduled`", async () => {
    const fixture = await releaseFixture()
    const error = await toolError(unscheduleDraft(unscheduleArgs(), fixture.ctx, fixture.call))
    expect(error.code).toBe("stale")
    await expectNothingSent(fixture)
  })

  test.each([
    ["a revision that is malformed", { revision: "xyz" }],
    ["a draft that is no id", { draft: "abc" }],
  ])("%s refuses before the call is made", async (_name, parts) => {
    const fixture = await releaseFixture()
    const error = await toolError(unscheduleDraft(unscheduleArgs(parts), fixture.ctx, fixture.call))
    expect(error.code).toBe("invalid_argument")
    expect(fixture.call.calls).toEqual([])
  })
})
