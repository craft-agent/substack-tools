import { ToolError } from "../errors"
import type { OwnPublication } from "../substack/own-publication"
import { revisionOf } from "./draft-checks"
import { draftId } from "./draft-id"
import { releaseState, type ReleaseState } from "./release-state"
import type { DraftUnscheduleInput } from "./unschedule-schemas"

/** What a call to cancel a draft's release is, worked out from its arguments alone: no request. */
export type UnschedulePlan = {
  /** The draft's id. */
  id: number
  /** The revision the call names, in its right form. */
  revision: string
}

/** The refusal of a draft that has no release: there is nothing to cancel. */
function notScheduled(): ToolError {
  return new ToolError(
    "invalid_argument",
    "The draft has no release scheduled, so there is nothing to cancel. Nothing was sent.",
    { details: { reason: "not_scheduled" } },
  )
}

/**
 * The plan of a call: the draft's id and the revision it names. `invalid_argument` for a draft that is no id and a
 * revision that is not one. The same arguments give the same plan.
 */
export function planUnschedule(args: DraftUnscheduleInput): UnschedulePlan {
  return { id: draftId(args.draft), revision: revisionOf(args.revision) }
}

/** Refuses a call no answer may let run, before anyone is asked: what `planUnschedule` refuses. It reads and contacts nothing. */
export function gateUnschedule(args: DraftUnscheduleInput): void {
  planUnschedule(args)
}

/**
 * The state of the draft `reply` is when its release may be cancelled, or the refusal of it: what `releaseState`
 * refuses (`upstream_error` for a reply that is not the draft, `invalid_argument` for a published draft, `stale` for
 * another revision), then `invalid_argument` (`details.reason` `not_scheduled`) for a draft with no release. Nothing
 * is sent.
 */
export function cancellable(reply: unknown, own: OwnPublication, plan: UnschedulePlan): ReleaseState {
  const state = releaseState(reply, own, plan)
  if (state.scheduled.length === 0) throw notScheduled()
  return state
}
