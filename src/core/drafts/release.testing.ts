import { PROFILE_URL } from "../substack/client"
import type { FakeWrite } from "../substack/call.testing"
import { idOf, ledgerOf, ledgerStep, leftover } from "../substack/outbox.testing"
import { ownCall, ownProfile } from "../substack/own-publication.testing"
import { ago, iso, MINUTE_MS } from "../substack/pacing.testing"
import { createFixture, type CreateFixture } from "./create.testing"
import { API, prepublishReply, prepublishUrl, viewUrl } from "./drafts.testing"
import { draftPublishInput, DRAFT_PUBLISH_ID, type DraftPublishInput } from "./publish-schemas"
import { DRAFT_ID, existingDraft, OLD_REVISION } from "./update.testing"

/** Fixtures the release tests share, beside the update's: a draft that can be published, and what Substack answers around it. */

/** The summary of the publication's dashboard and the request that publishes the draft, as the requests are written. */
export const SUMMARY_URL = `${API}/publish-dashboard/summary`
export const PUBLISH_URL = `${API}/drafts/${DRAFT_ID}/publish`

/** The reads a publication makes before it sends anything, in order: the profile, the draft and Substack's own checks of it. */
export const PUBLISH_READS = [PROFILE_URL, viewUrl(DRAFT_ID), prepublishUrl(DRAFT_ID)]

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
  /** The profile; an admin of `ann` whose user id is 7 by default. */
  profile?: unknown
}

/** A create fixture whose fake call answers every read a release makes and records the requests that change something. */
export type ReleaseFixture = CreateFixture & {
  /** The requests that publish, in order. */
  publishes(): FakeWrite[]
}

/** A temporary place to publish a draft from: the create's fixture, answering as `answers` say. */
export async function releaseFixture(answers: ReleaseAnswers = {}): Promise<ReleaseFixture> {
  const fixture = await createFixture()
  const reads: Record<string, () => unknown> = {
    [viewUrl(DRAFT_ID)]: answers.draft ?? (() => existingDraft()),
    [prepublishUrl(DRAFT_ID)]: answers.prepublish ?? (() => prepublishReply()),
    [SUMMARY_URL]: answers.summary ?? (() => ({ totalEmail: SUBSCRIBERS })),
  }
  const call = ownCall(
    (url) => {
      const answer = reads[String(url)]
      if (answer === undefined) throw new Error(`The fake was not told to answer ${String(url)}.`)
      return answer()
    },
    answers.profile ?? ownProfile(),
    "default",
    { outbox: fixture.outbox.outbox, write: answers.publish ?? (() => publishedPost()) },
  )
  return { ...fixture, call, publishes: () => call.writes }
}

/**
 * Leaves the ledger of an earlier publish of the draft whose outcome is unknown, as a call that died would have: the
 * `n`th, whose step was sent `n` minutes before the fixture's moment. `parts` replace the draft or the tool.
 */
export async function leaveUnsettled(
  { outbox }: Pick<CreateFixture, "outbox">,
  n = 1,
  parts: { tool?: string; draft?: number } = {},
): Promise<void> {
  const { tool = DRAFT_PUBLISH_ID, draft = DRAFT_ID } = parts
  const at = iso(ago(n * MINUTE_MS))
  await leftover(
    outbox.paths,
    idOf(n),
    ledgerOf([ledgerStep({ step: "publish", at })], { tool, draft, publication: "ann.substack.com", started: at }),
  )
}
