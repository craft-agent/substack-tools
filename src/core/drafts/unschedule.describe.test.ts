import { afterEach, describe, expect, test } from "bun:test"
import { wholeCallDescription } from "../describe"
import { ownCall, ownMembership, ownProfile, profileWith } from "../substack/own-publication.testing"
import { ago, iso, MINUTE_MS } from "../substack/pacing.testing"
import { writeTargets } from "../targets"
import type { ToolContext } from "../tool"
import { cleanUpCreate } from "./create.testing"
import { draftRevision } from "./revision"
import {
  leaveUnsettled,
  SCHEDULED_AT,
  SCHEDULED_REVISION,
  UNSCHEDULE_READS,
  unscheduleArgs,
  releaseFixture,
  type ReleaseFixture,
} from "./release.testing"
import { describeUnschedule } from "./unschedule-facts"
import { resolveUnschedule, unscheduleTargets } from "./unschedule-resolve"
import { draftUnscheduleInput, DRAFT_UNSCHEDULE_ID, type DraftUnscheduleInput } from "./unschedule-schemas"
import { existingDraft, OLD_REVISION, OLD_TITLE, scheduledDraft } from "./update.testing"

afterEach(cleanUpCreate)

const PUBLICATION_FACT = { label: "Publication", value: "Ann's Letter (ann.substack.com)" }
const EFFECT_FACT = {
  label: "Effect",
  value: { text: "The release is cancelled; the draft stays private, and nothing is published or emailed" },
}
const SCHEDULED_FACT = { label: "Scheduled for", value: { text: "{when}", values: { when: SCHEDULED_AT } } }
const DRAFT_FACT = { label: "Draft", value: { text: "{title} (id {id})", values: { title: OLD_TITLE, id: 7 } } }
const PINS = { account: "7", publication: "99", revision: SCHEDULED_REVISION }

/** A fixture whose draft is scheduled, as `parts` replace it. */
function scheduledFixture(parts: Record<string, unknown> = {}): Promise<ReleaseFixture> {
  return releaseFixture({ draft: () => scheduledDraft(SCHEDULED_AT, parts) })
}

/** The description of `args` as an entry point asks for it, resolved against the fixture's call. */
function described(args: DraftUnscheduleInput, fixture: ReleaseFixture) {
  const spec = {
    input: draftUnscheduleInput,
    describe: async (parsed: DraftUnscheduleInput, ctx: ToolContext) =>
      describeUnschedule(await resolveUnschedule(parsed, ctx, fixture.call)),
  }
  return wholeCallDescription(spec, args, fixture.ctx)
}

/** The describer's own answer to `args`, which rejects for a call it refuses. */
async function refusalOf(args: DraftUnscheduleInput, fixture: ReleaseFixture) {
  return describeUnschedule(await resolveUnschedule(args, fixture.ctx, fixture.call))
}

describe("the description of a cancellation", () => {
  test("shows the publication, what the call does, when the release was to be, and the draft, with no text", async () => {
    const fixture = await scheduledFixture()
    const description = await described(unscheduleArgs(), fixture)
    expect(description?.headline).toBeUndefined()
    expect(description?.facts).toEqual([PUBLICATION_FACT, EFFECT_FACT, SCHEDULED_FACT, DRAFT_FACT])
    expect(description?.text).toBeUndefined()
    expect(description?.pins).toEqual(PINS)
  })

  test("counts several releases and gives the first time", async () => {
    const schedules = [{ trigger_at: "2026-12-21T08:00:00.000Z" }, { trigger_at: SCHEDULED_AT }]
    const reply = existingDraft({ postSchedules: schedules })
    const fixture = await releaseFixture({ draft: () => reply })
    const description = await described(unscheduleArgs({ revision: draftRevision(reply) }), fixture)
    expect(fixture.call.requests).toEqual(UNSCHEDULE_READS)
    expect(description?.facts[2]).toEqual({
      label: "Scheduled for",
      value: { text: "{count} releases, the first at {when}", values: { count: 2, when: SCHEDULED_AT } },
    })
  })

  test("a publication with no name shows its host, and an untitled draft says so", async () => {
    const reply = scheduledDraft(SCHEDULED_AT, { draft_title: null })
    const fixture = await releaseFixture({
      draft: () => reply,
      profile: profileWith([ownMembership({}, { name: null })]),
    })
    const description = await described(unscheduleArgs({ revision: draftRevision(reply) }), fixture)
    expect(description?.facts[0]).toEqual({ label: "Publication", value: "ann.substack.com" })
    expect(description?.facts[3]).toEqual({
      label: "Draft",
      value: { text: "(untitled) (id {id})", values: { id: 7 } },
    })
  })

  test("names one earlier call of the tool on the draft whose outcome is unknown, after the draft", async () => {
    const fixture = await scheduledFixture()
    await leaveUnsettled(fixture, 1, { tool: DRAFT_UNSCHEDULE_ID, step: "unschedule" })
    await leaveUnsettled(fixture, 2, { tool: DRAFT_UNSCHEDULE_ID, step: "unschedule", draft: 8 })
    await leaveUnsettled(fixture, 3)
    const description = await described(unscheduleArgs(), fixture)
    expect(description?.facts.slice(-2)).toEqual([
      DRAFT_FACT,
      { label: "Earlier call", value: { text: "outcome unknown, sent {at}", values: { at: iso(ago(MINUTE_MS)) } } },
    ])
  })

  test("counts several and says when the latest was sent", async () => {
    const fixture = await scheduledFixture()
    for (const n of [3, 1, 2]) await leaveUnsettled(fixture, n, { tool: DRAFT_UNSCHEDULE_ID, step: "unschedule" })
    const description = await described(unscheduleArgs(), fixture)
    expect(description?.facts.at(-1)).toEqual({
      label: "Earlier call",
      value: {
        text: "{count} with an unknown outcome, the latest sent {at}",
        values: { count: 3, at: iso(ago(MINUTE_MS)) },
      },
    })
  })

  test("an unsettled call stops nothing: the description is drawn as it would be without it", async () => {
    const fixture = await scheduledFixture()
    const before = await described(unscheduleArgs(), fixture)
    await leaveUnsettled(fixture, 1, { tool: DRAFT_UNSCHEDULE_ID, step: "unschedule" })
    const after = await described(unscheduleArgs(), fixture)
    expect(after?.facts.slice(0, -1)).toEqual(before?.facts)
    expect(after?.pins).toEqual(before?.pins)
  })
})

describe("the targets of a cancellation", () => {
  test("are the publication, under the label the call resolved to, after one read of the draft", async () => {
    const { ctx } = await scheduledFixture()
    const call = ownCall(() => scheduledDraft(SCHEDULED_AT), ownProfile(), "work")
    expect(await unscheduleTargets(unscheduleArgs(), ctx, call)).toEqual(["work/ann.substack.com"])
    expect(call.requests).toEqual(UNSCHEDULE_READS)
    expect(call.calls).toEqual([{ account: undefined, kind: "read" }])
  })

  test("are never `*`, so an answer may be saved for the publication", async () => {
    const fixture = await scheduledFixture()
    const spec = {
      input: draftUnscheduleInput,
      targets: (args: DraftUnscheduleInput, ctx: ToolContext) => unscheduleTargets(args, ctx, fixture.call),
    }
    expect(await writeTargets(spec, unscheduleArgs(), fixture.ctx)).toEqual(["default/ann.substack.com"])
  })

  test.each([
    ["a draft with no release", existingDraft(), OLD_REVISION, "not_scheduled"],
    ["a published draft", existingDraft({ is_published: true }), SCHEDULED_REVISION, "published"],
    [
      "a draft that has changed",
      scheduledDraft(SCHEDULED_AT, { draft_title: "Edited" }),
      SCHEDULED_REVISION,
      "revision",
    ],
    ["a reply that is no draft", [], SCHEDULED_REVISION, "unexpected_reply"],
  ])("%s gives `*` through writeTargets, after the one read", async (_name, reply, revision, reason) => {
    const fixture = await releaseFixture({ draft: () => reply })
    const spec = {
      input: draftUnscheduleInput,
      targets: (args: DraftUnscheduleInput, ctx: ToolContext) => unscheduleTargets(args, ctx, fixture.call),
    }
    expect(await writeTargets(spec, unscheduleArgs({ revision }), fixture.ctx)).toEqual(["*"])
    await expect(unscheduleTargets(unscheduleArgs({ revision }), fixture.ctx, fixture.call)).rejects.toMatchObject({
      details: { reason },
    })
    expect(fixture.call.requests.slice(0, 2)).toEqual(UNSCHEDULE_READS)
  })
})

describe("the reads behind a description and its targets", () => {
  test("a description and the targets of one call make one paced read, with no summary and no checks", async () => {
    const fixture = await scheduledFixture()
    const { ctx, call } = fixture
    const [targets, resolved] = await Promise.all([
      unscheduleTargets(unscheduleArgs(), ctx, call),
      resolveUnschedule(unscheduleArgs(), ctx, call),
    ])
    expect(targets).toEqual(["default/ann.substack.com"])
    expect(resolved.state.scheduled).toEqual([SCHEDULED_AT])
    expect(call.calls).toEqual([{ account: undefined, kind: "read" }])
    expect(call.requests).toEqual(UNSCHEDULE_READS)
    expect(call.writes).toEqual([])
  })

  test("resolutions one after the other make a read each, and the same state gives the same description", async () => {
    const fixture = await scheduledFixture()
    const first = await described(unscheduleArgs(), fixture)
    const second = await described(unscheduleArgs(), fixture)
    expect(second).toEqual(first)
    expect(fixture.call.calls).toHaveLength(2)
  })

  test("a resolution holds the account, the signed-in user, the plan, the state and the earlier calls", async () => {
    const fixture = await scheduledFixture()
    await leaveUnsettled(fixture, 1, { tool: DRAFT_UNSCHEDULE_ID, step: "unschedule" })
    const resolution = await resolveUnschedule(unscheduleArgs({ account: "default" }), fixture.ctx, fixture.call)
    expect(resolution).toMatchObject({
      account: "default",
      userId: 7,
      plan: { id: 7, revision: SCHEDULED_REVISION },
      state: { revision: SCHEDULED_REVISION, scheduled: [SCHEDULED_AT] },
      unsettled: [{ draft: 7, status: "uncertain" }],
    })
    expect(resolution.own.host).toBe("ann.substack.com")
  })

  test.each([
    ["a published draft", "invalid_argument", existingDraft({ is_published: true }), "published"],
    ["a draft that has changed since it was read", "stale", existingDraft({ draft_title: "Edited" }), "revision"],
    ["a draft that is no longer scheduled", "stale", existingDraft(), "revision"],
  ])("%s is refused with %s", async (_name, code, reply, reason) => {
    const fixture = await releaseFixture({ draft: () => reply })
    await expect(refusalOf(unscheduleArgs(), fixture)).rejects.toMatchObject({ code, details: { reason } })
  })

  test("a reply that is no draft has no description", async () => {
    const fixture = await releaseFixture({ draft: () => [] })
    expect(await described(unscheduleArgs(), fixture)).toBeUndefined()
    await expect(refusalOf(unscheduleArgs(), fixture)).rejects.toMatchObject({
      code: "upstream_error",
      details: { reason: "unexpected_reply" },
    })
  })

  test("a draft with no release, read as it is, is refused as not_scheduled", async () => {
    const fixture = await releaseFixture()
    await expect(
      resolveUnschedule(unscheduleArgs({ revision: OLD_REVISION }), fixture.ctx, fixture.call),
    ).rejects.toMatchObject({ code: "invalid_argument", details: { reason: "not_scheduled" } })
  })
})
