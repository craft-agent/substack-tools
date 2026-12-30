import { afterEach, describe, expect, test } from "bun:test"
import { wholeCallDescription } from "../describe"
import { failure } from "../substack/client-reply"
import { PROFILE_URL } from "../substack/client"
import { ago, iso, MINUTE_MS } from "../substack/pacing.testing"
import { ownMembership, profileWith } from "../substack/own-publication.testing"
import type { ToolContext } from "../tool"
import { cleanUpCreate } from "./create.testing"
import { prepublishUrl, viewUrl } from "./drafts.testing"
import { describePublish } from "./publish-facts"
import { resolvePublish } from "./publish-resolve"
import { draftPublishInput, type DraftPublishInput } from "./publish-schemas"
import {
  leaveUnsettled,
  publishArgs,
  releaseFixture,
  SUBSCRIBERS,
  SUMMARY_URL,
  type ReleaseFixture,
} from "./release.testing"
import { draftRevision } from "./revision"
import { existingDraft, OLD_REVISION, OLD_TITLE, scheduledDraft } from "./update.testing"

afterEach(cleanUpCreate)

const PUBLICATION_FACT = { label: "Publication", value: "Ann's Letter (ann.substack.com)" }
const EFFECT_FACT = { label: "Effect", value: { text: "Public at once; publishing cannot be undone" } }
const DRAFT_FACT = { label: "Draft", value: { text: "{title} (id {id})", values: { title: OLD_TITLE, id: 7 } } }
const AUDIENCE_FACT = { label: "Audience", value: "everyone" }
const WORDS_FACT = { label: "Body", value: { text: "{words} words", values: { words: 6 } } }
const PINS = { account: "7", publication: "99", revision: OLD_REVISION }

/** The description of `args` as an entry point asks for it, resolved against the fixture's call. */
function described(args: DraftPublishInput, fixture: ReleaseFixture) {
  const spec = {
    input: draftPublishInput,
    describe: async (parsed: DraftPublishInput, ctx: ToolContext) =>
      describePublish(await resolvePublish(parsed, ctx, fixture.call)),
  }
  return wholeCallDescription(spec, args, fixture.ctx)
}

/** The describer's own answer to `args`, which rejects for a call it refuses. */
async function refusalOf(args: DraftPublishInput, fixture: ReleaseFixture) {
  return describePublish(await resolvePublish(args, fixture.ctx, fixture.call))
}

describe("the description of a publication", () => {
  test("shows the publication, that it is public at once, whom it emails, the draft, its audience and its length, with no text", async () => {
    const fixture = await releaseFixture()
    const description = await described(publishArgs(), fixture)
    expect(description?.headline).toBeUndefined()
    expect(description?.facts).toEqual([
      PUBLICATION_FACT,
      EFFECT_FACT,
      { label: "Email", value: { text: "{count} email subscribers", values: { count: SUBSCRIBERS } } },
      DRAFT_FACT,
      AUDIENCE_FACT,
      WORDS_FACT,
    ])
    expect(description?.text).toBeUndefined()
    expect(description?.pins).toEqual(PINS)
  })

  test("without an email it says nobody is emailed, pins the same and asks for no summary", async () => {
    const fixture = await releaseFixture()
    const description = await described(publishArgs({ send_email: false }), fixture)
    expect(description?.facts).toEqual([
      PUBLICATION_FACT,
      EFFECT_FACT,
      { label: "Email", value: { text: "nobody; the post is on the web only" } },
      DRAFT_FACT,
      AUDIENCE_FACT,
      WORDS_FACT,
    ])
    expect(description?.pins).toEqual(PINS)
    expect(fixture.call.requests).toEqual([PROFILE_URL, viewUrl(7)])
  })

  test("a call that emails reads the summary too, and never Substack's own checks", async () => {
    const fixture = await releaseFixture()
    await described(publishArgs(), fixture)
    expect(fixture.call.requests).toEqual([PROFILE_URL, viewUrl(7), SUMMARY_URL])
    expect(fixture.call.requests).not.toContain(prepublishUrl(7))
    expect(fixture.call.writes).toEqual([])
  })

  test.each([
    [
      "a summary that fails",
      () => {
        throw failure("upstream_error", "status", "no", { status: 500 })
      },
    ],
    ["a summary without the number", () => ({})],
    ["a number that is negative", () => ({ totalEmail: -3 })],
  ])("%s says every email subscriber, since their number could not be read", async (_name, summary) => {
    const fixture = await releaseFixture({ summary })
    const description = await described(publishArgs(), fixture)
    expect(description?.facts[2]).toEqual({
      label: "Email",
      value: { text: "every email subscriber; their number could not be read" },
    })
  })

  test("a summary that is refused as a session is refused with unauthenticated: it is the call's own failure", async () => {
    const fixture = await releaseFixture({
      summary: () => {
        throw failure("unauthenticated", "refused", "no")
      },
    })
    await expect(refusalOf(publishArgs(), fixture)).rejects.toMatchObject({
      code: "unauthenticated",
      details: { reason: "refused" },
    })
  })

  test("a narrower audience says which one narrows the number", async () => {
    const reply = existingDraft({ audience: "only_paid" })
    const fixture = await releaseFixture({ draft: () => reply })
    const description = await described(publishArgs({ revision: draftRevision(reply) }), fixture)
    expect(description?.facts.slice(2, 5)).toEqual([
      {
        label: "Email",
        value: {
          text: "those of {count} email subscribers the audience {audience} reaches",
          values: { count: SUBSCRIBERS, audience: "only_paid" },
        },
      },
      DRAFT_FACT,
      { label: "Audience", value: "only_paid" },
    ])
  })

  test("a draft with no audience shows none, and a publication with no name shows its host", async () => {
    const reply = existingDraft({ audience: null })
    const fixture = await releaseFixture({
      draft: () => reply,
      profile: profileWith([ownMembership({}, { name: null })]),
    })
    const description = await described(publishArgs({ revision: draftRevision(reply) }), fixture)
    expect(description?.facts.map(({ label }) => label)).toEqual(["Publication", "Effect", "Email", "Draft", "Body"])
    expect(description?.facts[0]).toEqual({ label: "Publication", value: "ann.substack.com" })
  })

  test("names one earlier call of the tool on the draft whose outcome is unknown", async () => {
    const fixture = await releaseFixture()
    await leaveUnsettled(fixture, 1)
    await leaveUnsettled(fixture, 2, { draft: 8 })
    await leaveUnsettled(fixture, 3, { tool: "substack_draft_schedule" })
    const description = await described(publishArgs(), fixture)
    expect(description?.facts.slice(-2)).toEqual([
      WORDS_FACT,
      { label: "Earlier call", value: { text: "outcome unknown, sent {at}", values: { at: iso(ago(MINUTE_MS)) } } },
    ])
  })

  test("counts several and says when the latest was sent", async () => {
    const fixture = await releaseFixture()
    await leaveUnsettled(fixture, 3)
    await leaveUnsettled(fixture, 1)
    await leaveUnsettled(fixture, 2)
    const description = await described(publishArgs({ send_email: false }), fixture)
    expect(description?.facts.at(-1)).toEqual({
      label: "Earlier call",
      value: {
        text: "{count} with an unknown outcome, the latest sent {at}",
        values: { count: 3, at: iso(ago(MINUTE_MS)) },
      },
    })
  })

  test("an unsettled call stops nothing: the description is drawn as it would be without it", async () => {
    const fixture = await releaseFixture()
    const before = await described(publishArgs(), fixture)
    await leaveUnsettled(fixture, 1)
    const after = await described(publishArgs(), fixture)
    expect(after?.facts.slice(0, -1)).toEqual(before?.facts)
    expect(after?.pins).toEqual(before?.pins)
  })
})

describe("the reads behind a description", () => {
  test("one description is one paced read, and overlapping ones share it", async () => {
    const fixture = await releaseFixture()
    const { ctx, call } = fixture
    await Promise.all([resolvePublish(publishArgs(), ctx, call), resolvePublish(publishArgs(), ctx, call)])
    expect(call.calls).toEqual([{ account: undefined, kind: "read" }])
    expect(call.requests).toEqual([PROFILE_URL, viewUrl(7), SUMMARY_URL])
  })

  test("the same state gives the same description, and each is read again", async () => {
    const fixture = await releaseFixture()
    const first = await described(publishArgs(), fixture)
    const second = await described(publishArgs(), fixture)
    expect(second).toEqual(first)
    expect(fixture.call.calls).toHaveLength(2)
  })

  test("a resolution holds the account, the signed-in user, the plan, the state, the number and the earlier calls", async () => {
    const fixture = await releaseFixture()
    await leaveUnsettled(fixture, 1)
    const resolution = await resolvePublish(publishArgs({ account: "default" }), fixture.ctx, fixture.call)
    expect(resolution).toMatchObject({
      account: "default",
      userId: 7,
      plan: { id: 7, revision: OLD_REVISION, sendEmail: true },
      state: { revision: OLD_REVISION, words: 6 },
      emailSubscribers: SUBSCRIBERS,
      unsettled: [{ draft: 7, status: "uncertain" }],
    })
    expect(resolution.own.host).toBe("ann.substack.com")
  })

  test.each([
    ["a published draft", "invalid_argument", existingDraft({ is_published: true }), "published"],
    ["a draft that has changed since it was read", "stale", existingDraft({ draft_title: "Edited" }), "revision"],
    ["a draft that was scheduled since it was read", "stale", scheduledDraft(), "revision"],
  ])("%s is refused with %s, before the summary is read", async (_name, code, reply, reason) => {
    const fixture = await releaseFixture({ draft: () => reply })
    await expect(refusalOf(publishArgs(), fixture)).rejects.toMatchObject({ code, details: { reason } })
    expect(fixture.call.requests).not.toContain(SUMMARY_URL)
  })

  test("a reply that is no draft has no description, and the summary is not read", async () => {
    const fixture = await releaseFixture({ draft: () => [] })
    expect(await described(publishArgs(), fixture)).toBeUndefined()
    await expect(refusalOf(publishArgs(), fixture)).rejects.toMatchObject({
      code: "upstream_error",
      details: { reason: "unexpected_reply" },
    })
    expect(fixture.call.requests).not.toContain(SUMMARY_URL)
  })

  test("a scheduled draft that is read as it is, and one with no title or text, are refused with their own reason", async () => {
    const scheduled = scheduledDraft()
    const untitled = existingDraft({ draft_title: null })
    const empty = existingDraft({ draft_body: "" })
    for (const [reply, reason] of [
      [scheduled, "scheduled"],
      [untitled, "no_title"],
      [empty, "no_text"],
    ] as const) {
      const fixture = await releaseFixture({ draft: () => reply })
      await expect(
        resolvePublish(publishArgs({ revision: draftRevision(reply) }), fixture.ctx, fixture.call),
      ).rejects.toMatchObject({ code: "invalid_argument", details: { reason } })
    }
  })
})
