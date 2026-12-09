import { PROFILE_URL } from "../substack/client"
import type { FakeWrite } from "../substack/call.testing"
import { idOf, ledgerOf, ledgerStep, leftover } from "../substack/outbox.testing"
import { ownCall, ownProfile } from "../substack/own-publication.testing"
import { ago, iso, MINUTE_MS } from "../substack/pacing.testing"
import type { PacedFixture } from "../substack/paced-call.testing"
import { createFixture, type CreateFixture } from "./create.testing"
import { API, prepublishReply, prepublishUrl, viewUrl } from "./drafts.testing"
import { draftPublishInput, DRAFT_PUBLISH_ID, type DraftPublishInput } from "./publish-schemas"
import { draftRevision } from "./revision"
import { draftScheduleInput, type DraftScheduleInput } from "./schedule-schemas"
import { draftUnscheduleInput, type DraftUnscheduleInput } from "./unschedule-schemas"
import { changedBy, DRAFT_ID, existingDraft, OLD_REVISION, scheduledDraft } from "./update.testing"

/** Fixtures the release tests share, beside the update's: a draft that can be published, and what Substack answers around it. */

/** The summary of the publication's dashboard and the request that publishes the draft, as the requests are written. */
export const SUMMARY_URL = `${API}/publish-dashboard/summary`
export const PUBLISH_URL = `${API}/drafts/${DRAFT_ID}/publish`

/** The request that cancels the draft's release, as it is written. */
export const UNSCHEDULE_URL = `${API}/drafts/${DRAFT_ID}/scheduled_release`

/** The request that makes the draft's release, as it is written: the cancellation's address, with a POST. */
export const SCHEDULE_URL = UNSCHEDULE_URL

/** The request that sets the draft's email setting, as it is written: the draft's own address, with a PUT. */
export const SET_EMAIL_URL = viewUrl(DRAFT_ID)

/** The reads a publication makes before it sends anything, in order: the profile, the draft and Substack's own checks of it. */
export const PUBLISH_READS = [PROFILE_URL, viewUrl(DRAFT_ID), prepublishUrl(DRAFT_ID)]

/** The reads a cancellation makes before it sends anything, in order: the profile and the draft. */
export const UNSCHEDULE_READS = [PROFILE_URL, viewUrl(DRAFT_ID)]

/** The reads a schedule makes before it sends anything, in order: the profile and the draft; Substack's checks are not read. */
export const SCHEDULE_READS = UNSCHEDULE_READS

/** The release time the schedule tests ask for, some days after the fixture's clock, as the call writes it: with an offset. */
export const ASKED_AT = "2026-03-05T09:30:00+02:00"

/** That moment as a result gives it, and as the request that makes the release sends it. */
export const ASKED_ISO = "2026-03-05T07:30:00.000Z"
export const ASKED_TRIGGER = "2026-03-05T07:30:00+00:00"

/** When `scheduledDraft()` is to be released, as Substack gives it. */
export const SCHEDULED_AT = "2026-12-20T08:00:00.000Z"

/** The revision of `scheduledDraft()`, which is another than `OLD_REVISION`: a release is part of the state. */
export const SCHEDULED_REVISION = draftRevision(scheduledDraft(SCHEDULED_AT))

/** How many email subscribers the fake summary says the publication has. */
export const SUBSCRIBERS = 4200

/** How many words the body of `existingDraft()` holds: two paragraphs of three. */
export const OLD_WORDS = 6

/** The reply to the request that publishes: the post, with the slug and the link Substack gives it. */
export function publishedPost(parts: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: DRAFT_ID,
    is_published: true,
    slug: "old-title-9137",
    canonical_url: "https://ann.substack.com/p/old-title-9137",
    ...parts,
  }
}

/** The tool's arguments as a harness would send them, checked by the input schema; the post is emailed unless `parts` say otherwise. */
export function publishArgs(parts: Record<string, unknown> = {}): DraftPublishInput {
  return draftPublishInput.parse({ draft: String(DRAFT_ID), revision: OLD_REVISION, send_email: true, ...parts })
}

/** The tool's arguments for a cancellation as a harness would send them, checked by the input schema; the scheduled draft is named unless `parts` say otherwise. */
export function unscheduleArgs(parts: Record<string, unknown> = {}): DraftUnscheduleInput {
  return draftUnscheduleInput.parse({ draft: String(DRAFT_ID), revision: SCHEDULED_REVISION, ...parts })
}

/**
 * The tool's arguments for a schedule as a harness would send them, checked by the input schema; the draft is named
 * as `existingDraft()` stands, for `ASKED_AT`, with an email, unless `parts` say otherwise.
 */
export function scheduleArgs(parts: Record<string, unknown> = {}): DraftScheduleInput {
  return draftScheduleInput.parse({
    draft: String(DRAFT_ID),
    revision: OLD_REVISION,
    at: ASKED_AT,
    send_email: true,
    ...parts,
  })
}

/** The draft as it shows once it is scheduled for `ASKED_ISO`, with an email; `parts` replace or add keys. */
export function releasedDraft(parts: Record<string, unknown> = {}): Record<string, unknown> {
  return scheduledDraft(ASKED_ISO, parts)
}

/** What the fake answers besides the defaults. */
export type ReleaseAnswers = {
  /** The draft, asked at every read of it; `existingDraft()` by default. */
  draft?: () => unknown
  /** Substack's own checks of the draft; no errors by default. */
  prepublish?: () => unknown
  /** The dashboard's summary; `SUBSCRIBERS` email subscribers by default. */
  summary?: () => unknown
  /** The reply to the request that publishes; `publishedPost()` by default. */
  publish?: (request: FakeWrite) => unknown
  /** The reply to the request that cancels the release; `null` by default, since Substack's reply is not known. */
  unschedule?: (request: FakeWrite) => unknown
  /** The reply to the request that sets the email setting; the draft with what was sent by default. */
  setEmail?: (request: FakeWrite) => unknown
  /** The reply to the request that makes the release; `null` by default, since Substack's reply is not known. */
  schedule?: (request: FakeWrite) => unknown
  /** The profile; an admin of `ann` whose user id is 7 by default. */
  profile?: unknown
}

/**
 * The answers of a draft that is `before()` until the request that cancels its release is sent (`scheduledDraft()` by
 * default), and `after()` from then on, even when that request fails; `unschedule` is the reply to the request, `null`
 * by default.
 */
export function cancelledAnswers(
  after: () => unknown,
  unschedule: (request: FakeWrite) => unknown = () => null,
  before: () => unknown = () => scheduledDraft(SCHEDULED_AT),
): ReleaseAnswers {
  let sent = false
  return {
    draft: () => (sent ? after() : before()),
    unschedule: (request) => {
      sent = true
      return unschedule(request)
    },
  }
}

/**
 * The answers of a draft that is `before()` until the request that makes its release is sent (`existingDraft()` by
 * default), and `after()` from then on, even when that request fails; `schedule` is the reply to the request, `null`
 * by default.
 */
export function scheduledAnswers(
  after: () => unknown,
  schedule: (request: FakeWrite) => unknown = () => null,
  before: () => unknown = () => existingDraft(),
): ReleaseAnswers {
  let sent = false
  return {
    draft: () => (sent ? after() : before()),
    schedule: (request) => {
      sent = true
      return schedule(request)
    },
  }
}

/** A create fixture whose fake call answers every read a release makes and records the requests that change something. */
export type ReleaseFixture = CreateFixture & {
  /** The requests that publish, in order. */
  publishes(): FakeWrite[]
  /** The requests that cancel a release, in order. */
  unschedules(): FakeWrite[]
  /** The requests that set the draft's email setting, in order. */
  emailSettings(): FakeWrite[]
  /** The requests that make a release, in order. */
  schedules(): FakeWrite[]
}

/** A temporary place to publish a draft from: the create's fixture, answering as `answers` say. */
export async function releaseFixture(answers: ReleaseAnswers = {}): Promise<ReleaseFixture> {
  const fixture = await createFixture()
  const reads: Record<string, () => unknown> = {
    [viewUrl(DRAFT_ID)]: answers.draft ?? (() => existingDraft()),
    [prepublishUrl(DRAFT_ID)]: answers.prepublish ?? (() => prepublishReply()),
    [SUMMARY_URL]: answers.summary ?? (() => ({ totalEmail: SUBSCRIBERS })),
  }
  const writes: Record<string, (request: FakeWrite) => unknown> = {
    [`POST ${PUBLISH_URL}`]: answers.publish ?? (() => publishedPost()),
    [`DELETE ${UNSCHEDULE_URL}`]: answers.unschedule ?? (() => null),
    [`PUT ${SET_EMAIL_URL}`]: answers.setEmail ?? changedBy,
    [`POST ${SCHEDULE_URL}`]: answers.schedule ?? (() => null),
  }
  const call = ownCall(
    (url) => {
      const answer = reads[String(url)]
      if (answer === undefined) throw new Error(`The fake was not told to answer ${String(url)}.`)
      return answer()
    },
    answers.profile ?? ownProfile(),
    "default",
    {
      outbox: fixture.outbox.outbox,
      write: (request) => {
        const answer = writes[`${request.method} ${request.url.href}`]
        if (answer === undefined) {
          throw new Error(`The fake was not told to answer ${request.method} ${request.url.href}.`)
        }
        return answer(request)
      },
    },
  )
  return {
    ...fixture,
    call,
    publishes: () => call.writes.filter(({ method, url }) => method === "POST" && url.href === PUBLISH_URL),
    unschedules: () => call.writes.filter(({ method }) => method === "DELETE"),
    emailSettings: () => call.writes.filter(({ method }) => method === "PUT"),
    schedules: () => call.writes.filter(({ method, url }) => method === "POST" && url.href === SCHEDULE_URL),
  }
}

/** What the fake server of a paced fixture saw, as method and path. */
export function seen(fixture: PacedFixture): string[] {
  return fixture.server.requests.map((request) => `${request.method} ${request.url}`)
}

/**
 * Leaves the ledger of an earlier publish of the draft whose outcome is unknown, as a call that died would have: the
 * `n`th, whose step was sent `n` minutes before the fixture's moment. `parts` replace the draft, the tool or the step's name.
 */
export async function leaveUnsettled(
  { outbox }: Pick<CreateFixture, "outbox">,
  n = 1,
  parts: { tool?: string; draft?: number; step?: string } = {},
): Promise<void> {
  const { tool = DRAFT_PUBLISH_ID, draft = DRAFT_ID, step = "publish" } = parts
  const at = iso(ago(n * MINUTE_MS))
  await leftover(
    outbox.paths,
    idOf(n),
    ledgerOf([ledgerStep({ step, at })], { tool, draft, publication: "ann.substack.com", started: at }),
  )
}
