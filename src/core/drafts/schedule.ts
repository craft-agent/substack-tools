import { substackCall } from "../substack/call"
import { countUnsettled } from "../substack/unsettled"
import { ANY_TARGET } from "../targets"
import { defineTool } from "../tool"
import { draftId } from "./draft-id"
import { MAX_AHEAD_DAYS, MIN_AHEAD_MINUTES } from "./release-time"
import { REVISION_LENGTH } from "./revision"
import { describeSchedule } from "./schedule-facts"
import { gateSchedule } from "./schedule-plan"
import { resolveSchedule } from "./schedule-resolve"
import {
  DRAFT_SCHEDULE_ID,
  draftScheduleInput,
  draftScheduleOutput,
  type DraftScheduleOutput,
} from "./schedule-schemas"
import { scheduleWithConsent } from "./schedule-send"
import { EMAIL_BOUND, UNSETTLED_BOUND } from "./unsettled"

/** Schedules the release of a draft of the account's own publication at a time the call names, with or without an email to subscribers. */
export const substackDraftSchedule = defineTool({
  id: DRAFT_SCHEDULE_ID,
  title: "Schedule a Substack draft",
  intent: "About to schedule a Substack draft's release",
  description:
    "Schedule the release of a draft of the signed-in account's own Substack publication: its primary one, or the one `publication` names, which must be one the account is admin of. " +
    "The post goes public at `at`, whether or not anyone is there, and the release can be cancelled with `substack_draft_unschedule` until then. " +
    `\`at\` is required: a time with the person's own UTC offset, such as \`2030-01-15T09:30:00+01:00\` or \`2030-01-15T08:30:00Z\`, at least ${MIN_AHEAD_MINUTES} minutes and at most ${MAX_AHEAD_DAYS} days from now; a time without an offset is refused, since it means a different moment on every machine. ` +
    `\`draft\` is the draft's id and \`revision\` the one \`substack_draft_read\` \`view\` gave for it (${REVISION_LENGTH} hex characters): the draft is read again, and one that has changed since is refused as \`stale\`, with nothing sent. ` +
    "`send_email` is required and the person's to decide, never yours: `true` has Substack email the post to the publication's email subscribers at the release (the draft's audience narrows who gets it), `false` puts it on the web only. An email cannot be recalled. " +
    "Read the draft with `substack_draft_read` `view` first, and show the person what goes out and when. " +
    "Refused with nothing sent, as `invalid_argument` with `details.reason`: `at_format` (not a time that exists), `at_offset` (no UTC offset), `at_too_soon`, `at_too_far`, `published` (the draft is out already), `scheduled` (it has a release already: cancel it with `substack_draft_unschedule` first, read the draft again for its new `revision`, and schedule it anew), `no_title` and `no_text`. Substack's own check of the draft is not read. " +
    "The person is shown the publication, when the post is public, whom it is emailed to, the draft, its audience, the body's length in words and any earlier call of this tool on the draft whose outcome is unknown before the call runs; it is asked every time, and one whose prompt went stale fails as `stale`, to be called again. " +
    "It sends up to two requests: it sets the draft's email setting when that differs from `send_email`, then makes the release. Nothing is rolled back: when the release is refused after the setting was changed, the error says the setting was changed and was not changed back. " +
    "The draft is read once afterwards, since what Substack answers is not known: `shown` is `published` (the draft is published, so the release may have gone out: read it and tell the person), else `as_asked` (exactly one release, at `at`, and the email setting as asked), `differs` (anything else: tell the person exactly what the draft shows, read it with `substack_draft_read` `view` and decide with them) or `unread` (it could not be read, and the schedule is not undone). " +
    "`uncertain` means the release may have been made, or the email setting changed with no release requested: the error says what a look afterwards showed, so read the draft with `substack_draft_read` `view`, and never schedule it again before a person has looked. Nothing is retried. " +
    "Each call that sends a request is one write against the account's daily cap, and one that sends two is one; one that is refused is none.",
  toolset: "publishing",
  class: "administrative",
  targets: () => [ANY_TARGET],
  gate: gateSchedule,
  describe: async (args, ctx) => describeSchedule(await resolveSchedule(args, ctx, substackCall(ctx))),
  needsDescription: true,
  input: draftScheduleInput,
  output: draftScheduleOutput,
  bounds: { email: EMAIL_BOUND, unsettled: UNSETTLED_BOUND },
  measure: async (args, ctx) => ({
    email: args.send_email,
    unsettled: await countUnsettled(substackCall(ctx), args.account, DRAFT_SCHEDULE_ID, draftId(args.draft)),
  }),
  async execute(args, ctx): Promise<DraftScheduleOutput> {
    return scheduleWithConsent(substackDraftSchedule, args, ctx, substackCall(ctx))
  },
})
