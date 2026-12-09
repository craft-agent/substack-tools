import { substackCall } from "../substack/call"
import { defineTool } from "../tool"
import { REVISION_LENGTH } from "./revision"
import { describeUnschedule } from "./unschedule-facts"
import { gateUnschedule } from "./unschedule-plan"
import { resolveUnschedule, unscheduleTargets } from "./unschedule-resolve"
import { DRAFT_UNSCHEDULE_ID, draftUnscheduleInput, draftUnscheduleOutput } from "./unschedule-schemas"
import { unscheduleDraft } from "./unschedule-send"

/** Cancels the scheduled release of a draft of the account's own publication, as the draft was read; the draft stays private. */
export const substackDraftUnschedule = defineTool({
  id: DRAFT_UNSCHEDULE_ID,
  title: "Cancel a Substack draft's release",
  intent: "About to cancel a scheduled release on Substack",
  description:
    "Cancel the scheduled release of a draft of the signed-in account's own Substack publication: its primary one, or the one `publication` names, which must be one the account is admin of. " +
    "The draft stays a private draft: nothing is published or emailed, and its title and body are not touched. " +
    `\`draft\` is the draft's id and \`revision\` the one \`substack_draft_read\` \`view\` gave for it (${REVISION_LENGTH} hex characters): the draft is read again, and one that has changed since is refused as \`stale\`, with nothing sent. ` +
    "Refused with nothing sent, as `invalid_argument` with `details.reason`: `published` (the draft is out already) and `not_scheduled` (nothing is scheduled, so there is nothing to cancel). " +
    "The person is shown the publication, that the release is cancelled and the draft stays private, when it was to be released, the draft and any earlier call of this tool on the draft whose outcome is unknown before the call runs; one whose prompt went stale fails as `stale`, to be called again. " +
    "The draft is read once after the cancellation, since what Substack answers is not known: `shown` is `published` (the draft is published, so the release may have gone out first: read it and tell the person), else `cancelled` (the draft shows no release), `still_scheduled` (it is not published and still shows one: read it and decide with the person) or `unread` (it could not be read, and the cancellation is not undone); `cancelled` lists the release times the draft held before. " +
    "`uncertain` means the release may have been cancelled: the error says what a look afterwards showed, so read the draft with `substack_draft_read` `view`, and never cancel again before a person has looked. Nothing is retried. " +
    "Each call that sends the request is one write against the account's daily cap; one that is refused is none.",
  toolset: "publishing",
  class: "overwrite",
  targets: (args, ctx) => unscheduleTargets(args, ctx, substackCall(ctx)),
  gate: gateUnschedule,
  describe: async (args, ctx) => describeUnschedule(await resolveUnschedule(args, ctx, substackCall(ctx))),
  input: draftUnscheduleInput,
  output: draftUnscheduleOutput,
  async execute(args, ctx) {
    return unscheduleDraft(args, ctx, substackCall(ctx))
  },
})
