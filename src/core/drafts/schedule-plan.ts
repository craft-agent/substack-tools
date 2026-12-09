import { ToolError } from "../errors"
import { requireRuntime } from "../runtime"
import type { OwnPublication } from "../substack/own-publication"
import type { ToolContext } from "../tool"
import { revisionOf } from "./draft-checks"
import { draftId } from "./draft-id"
import { releaseState, requireReleasable, type ReleaseState } from "./release-state"
import { releaseTime, type ReleaseTime } from "./release-time"
import type { DraftScheduleInput } from "./schedule-schemas"

/** What a call to schedule a draft's release is, worked out from its arguments and the clock alone: no request. */
export type SchedulePlan = {
  /** The draft's id. */
  id: number
  /** The revision the call names, in its right form. */
  revision: string
  /** Whether the call asks Substack to email the post to subscribers when it is released. */
  sendEmail: boolean
  /** When the call asks for the release. */
  time: ReleaseTime
}

/** The refusal of a draft that is scheduled already: its release is cancelled before it is scheduled anew. */
function scheduledDraft(): ToolError {
  return new ToolError(
    "invalid_argument",
    "The draft is scheduled for release already, so it is not scheduled again. Cancel its release with `substack_draft_unschedule` first, " +
      "read the draft again with `substack_draft_read` `view` for its new `revision`, and call again.",
    { details: { reason: "scheduled" } },
  )
}

/**
 * The plan of a call at `now` (epoch ms): the draft's id, the revision it names, whether it emails and when it is to
 * be released. `invalid_argument` for a draft that is no id, a revision that is not one and a time `releaseTime`
 * refuses. The same arguments at the same moment give the same plan.
 */
export function planSchedule(args: DraftScheduleInput, now: number): SchedulePlan {
  return {
    id: draftId(args.draft),
    revision: revisionOf(args.revision),
    sendEmail: args.send_email,
    time: releaseTime(args.at, now),
  }
}

/**
 * Refuses a call no answer may let run, before anyone is asked: what `planSchedule` refuses at the runtime's clock. It
 * reads and contacts nothing.
 */
export function gateSchedule(args: DraftScheduleInput, ctx: ToolContext): void {
  planSchedule(args, requireRuntime(ctx, "Writes").runtime.now())
}

/**
 * The state of the draft `reply` is when it may be scheduled, or the refusal of it: what `releaseState` refuses
 * (`upstream_error` for a reply that is not the draft, `invalid_argument` for a published draft, `stale` for another
 * revision), then `invalid_argument` (`details.reason` `scheduled`) for a draft that is scheduled already, then what
 * `requireReleasable` refuses. Nothing is sent.
 */
export function schedulable(reply: unknown, own: OwnPublication, plan: SchedulePlan): ReleaseState {
  const state = releaseState(reply, own, plan)
  if (state.scheduled.length > 0) throw scheduledDraft()
  requireReleasable(state)
  return state
}
