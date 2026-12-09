import { isToolError, type ToolError } from "../errors"
import type { SubstackCall } from "../substack/call"
import type { SubstackClient } from "../substack/client"
import type { WriteEntry } from "../substack/outbox"
import {
  namedPublication,
  ownSubstackHost,
  publicationSummary,
  signedInPublication,
  type OwnPublication,
} from "../substack/own-publication"
import { uncertainWrite } from "../substack/uncertain-write"
import type { ToolContext } from "../tool"
import { PUBLISHED_HINT, readRelease, type ReleaseShown, UNREAD_HINT } from "./release-look"
import { cancellable, planUnschedule, type UnschedulePlan } from "./unschedule-plan"
import { DRAFT_UNSCHEDULE_ID, type DraftUnscheduleInput, type DraftUnscheduleOutput } from "./unschedule-schemas"

/** The ledger's name for the request that cancels the release, which is the write itself. */
const UNSCHEDULE_STEP = "unschedule"

/** What the draft showed of its release when it was read after the cancellation; `shown` of a result. */
type Shown = DraftUnscheduleOutput["shown"]

/**
 * What one look at the draft after an `uncertain` cancellation found: it is not published and shows no release
 * (`cancelled`), it is not published and shows one (`scheduled`), it is published (`published`), or it could not be
 * read (`failed`).
 */
type Look = "cancelled" | "scheduled" | "published" | "failed"

/** The look each reading of the draft is reported as. */
const LOOKS: Readonly<Record<Shown, Look>> = {
  cancelled: "cancelled",
  still_scheduled: "scheduled",
  published: "published",
  unread: "failed",
}

/** What the look showed, as a hint: what was seen, never what happened. */
const LOOK_HINTS: Readonly<Record<Look, string>> = {
  cancelled: "Hint only: the draft shows no release now.",
  scheduled: "Hint only: the draft still shows a release.",
  published: PUBLISHED_HINT,
  failed: UNREAD_HINT,
}

/** The note of a result, by what the draft showed: what the call did and what the person has to do about it. */
const NOTES: Readonly<Record<Shown, string>> = {
  cancelled: "The release is cancelled and the draft is a private draft again; nothing was published or emailed.",
  still_scheduled:
    "Substack took the cancellation, but the draft still shows a release. Read it with `substack_draft_read` `view` and decide with the person; do not cancel it again before then.",
  published:
    "Substack took the cancellation, but the draft is published, so the release may have gone out before it. Read it with `substack_draft_read` `view` and tell the person.",
  unread:
    "Substack took the cancellation, but the draft could not be read afterwards. Read it with `substack_draft_read` `view` to see whether a release is left.",
}

/**
 * What a read of the draft after the cancellation shows: `published` for a published draft, whatever release times it
 * lists; else `cancelled` when it shows no release and `still_scheduled` when it shows one; `unread` for no read.
 */
function shownOf(shown: ReleaseShown | null): Shown {
  if (shown === null) return "unread"
  if (shown.published) return "published"
  return shown.scheduled.length === 0 ? "cancelled" : "still_scheduled"
}

/** The error of a release that may have been cancelled: what the client said, what the look showed, and what to do. */
function uncertainUnschedule(error: ToolError, look: Look, id: number): ToolError {
  const advice =
    `The release may have been cancelled. ${LOOK_HINTS[look]} ` +
    "Read the draft with `substack_draft_read` `view`, and do not cancel the release again before a person has looked."
  return uncertainWrite(error, UNSCHEDULE_STEP, { look, draft: id }, advice)
}

/**
 * Sends the request that cancels, once, with no body; any reply the client lets through is a success, since its shape
 * is not known. An `uncertain` failure of the request gets one look at the draft before it is thrown; any other
 * failure passes through as it is.
 */
async function sendUnschedule(
  client: SubstackClient,
  entry: WriteEntry,
  own: OwnPublication,
  plan: UnschedulePlan,
): Promise<void> {
  try {
    await entry.step(UNSCHEDULE_STEP, { decisive: true }, () =>
      client.send("DELETE", `${own.api}/drafts/${plan.id}/scheduled_release`),
    )
  } catch (error) {
    if (!isToolError(error) || error.code !== "uncertain") throw error
    throw uncertainUnschedule(error, LOOKS[shownOf(await readRelease(client, own, plan.id))], plan.id)
  }
}

/**
 * Cancels the draft's release as one write call: finds the account's publication and reads the draft (every refusal
 * of that sends nothing and opens no ledger), then cancels once and reads the draft once more for what it shows. The
 * ledger of the write is removed when it ends known and kept when the step is `uncertain` or never answered. Nothing
 * is retried, a read that fails never turns the success into an error, and no message, error or ledger holds a title
 * or a body. Local arguments are checked again here and refuse before a request.
 */
export async function unscheduleDraft(
  args: DraftUnscheduleInput,
  ctx: ToolContext,
  call: SubstackCall,
): Promise<DraftUnscheduleOutput> {
  const plan = planUnschedule(args)
  const named = namedPublication(args.publication)

  const { account, result } = await call({ account: args.account, kind: "write" }, async (client, outbox) => {
    const { own } = await signedInPublication(client, named)
    const state = cancellable(await client.get(`${own.api}/drafts/${plan.id}`), own, plan)
    const entry = await outbox.begin({ tool: DRAFT_UNSCHEDULE_ID, publication: ownSubstackHost(own), draft: plan.id })
    try {
      await sendUnschedule(client, entry, own, plan)
      return { own, state, shown: await readRelease(client, own, plan.id) }
    } finally {
      await entry.close()
    }
  })
  const shown = shownOf(result.shown)
  return {
    account,
    publication: publicationSummary(result.own),
    draft: result.shown?.draft ?? null,
    cancelled: result.state.scheduled,
    shown,
    note: NOTES[shown],
  }
}
