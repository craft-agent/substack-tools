import { ToolError } from "../errors"
import type { OwnPublication } from "../substack/own-publication"
import { revisionOf } from "./draft-checks"
import { draftId } from "./draft-id"
import type { DraftPublishInput } from "./publish-schemas"
import { releaseState, requireReleasable, type ReleaseState } from "./release-state"

/** What a call to publish a draft is, worked out from its arguments alone: no request. */
export type PublishPlan = {
  /** The draft's id. */
  id: number
  /** The revision the call names, in its right form. */
  revision: string
  /** Whether the call asks Substack to email the post to subscribers. */
  sendEmail: boolean
}

/** The refusal of a draft that is scheduled: its release is cancelled before it is published now. */
function scheduledDraft(): ToolError {
  return new ToolError(
    "invalid_argument",
    "The draft is scheduled for release, so it is not published now. Cancel its release with `substack_draft_unschedule` first, " +
      "read the draft again with `substack_draft_read` `view` for its new `revision`, and call again.",
    { details: { reason: "scheduled" } },
  )
}

/**
 * The plan of a call: the draft's id, the revision it names and whether it emails. `invalid_argument` for a draft that
 * is no id and a revision that is not one. The same arguments give the same plan.
 */
export function planPublish(args: DraftPublishInput): PublishPlan {
  return { id: draftId(args.draft), revision: revisionOf(args.revision), sendEmail: args.send_email }
}

/** Refuses a call no answer may let run, before anyone is asked: what `planPublish` refuses. It reads and contacts nothing. */
export function gatePublish(args: DraftPublishInput): void {
  planPublish(args)
}

/**
 * The state of the draft `reply` is when it may be published, or the refusal of it: what `releaseState` refuses
 * (`upstream_error` for a reply that is not the draft, `invalid_argument` for a published draft, `stale` for another
 * revision), then `invalid_argument` (`details.reason` `scheduled`) for a draft that is scheduled, then what
 * `requireReleasable` refuses. Nothing is sent.
 */
export function publishable(reply: unknown, own: OwnPublication, plan: PublishPlan): ReleaseState {
  const state = releaseState(reply, own, plan)
  if (state.scheduled.length > 0) throw scheduledDraft()
  requireReleasable(state)
  return state
}
