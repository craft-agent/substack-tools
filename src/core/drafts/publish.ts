import { substackCall } from "../substack/call"
import { countUnsettled } from "../substack/unsettled"
import { ANY_TARGET } from "../targets"
import { defineTool } from "../tool"
import { draftId } from "./draft-id"
import { gatePublish } from "./publish-plan"
import { describePublish } from "./publish-facts"
import { resolvePublish } from "./publish-resolve"
import { DRAFT_PUBLISH_ID, draftPublishInput, draftPublishOutput, type DraftPublishOutput } from "./publish-schemas"
import { publishWithConsent } from "./publish-send"
import { REVISION_LENGTH } from "./revision"
import { EMAIL_BOUND, UNSETTLED_BOUND } from "./unsettled"

/** Publishes a draft of the account's own publication now, as the draft was read, with or without an email to subscribers. */
export const substackDraftPublish = defineTool({
  id: DRAFT_PUBLISH_ID,
  title: "Publish a Substack draft",
  intent: "About to publish a Substack draft",
  description:
    "Publish a draft of the signed-in account's own Substack publication now: its primary one, or the one `publication` names, which must be one the account is admin of. " +
    "The post is public at once and this cannot be undone. " +
    `\`draft\` is the draft's id and \`revision\` the one \`substack_draft_read\` \`view\` gave for it (${REVISION_LENGTH} hex characters): the draft is read again, and one that has changed since is refused as \`stale\`, with nothing sent. ` +
    "`send_email` is required and the person's to decide, never yours: `true` has Substack email the post to the publication's email subscribers (the draft's audience narrows who gets it), `false` puts it on the web only. An email cannot be recalled. " +
    "Read the draft with `substack_draft_read` `view` and its checks with `prepublish` first, and show the person what goes out. " +
    "Refused with nothing sent, as `invalid_argument` with `details.reason`: `published` (the draft is out already), `scheduled` (cancel its release with `substack_draft_unschedule` first), `no_title`, `no_text`, and `prepublish` when Substack's own check names an error (`details.errors` lists their identifiers, at most 10). " +
    "The person is shown the publication, that the post is public at once, whom it is emailed to, the draft, its audience, the body's length in words and any earlier call of this tool on the draft whose outcome is unknown before the call runs; it is asked every time, and one whose prompt went stale fails as `stale`, to be called again. " +
    "`uncertain` means the draft may have been published, and emailed when asked: the error says what a look afterwards showed, so check `substack_publication_read` `published`, and never publish it again before a person has looked. Nothing is retried. " +
    "Each call that sends the request is one write against the account's daily cap; one that is refused is none.",
  toolset: "publishing",
  class: "administrative",
  targets: () => [ANY_TARGET],
  gate: gatePublish,
  describe: async (args, ctx) => describePublish(await resolvePublish(args, ctx, substackCall(ctx))),
  needsDescription: true,
  input: draftPublishInput,
  output: draftPublishOutput,
  bounds: { email: EMAIL_BOUND, unsettled: UNSETTLED_BOUND },
  measure: async (args, ctx) => ({
    email: args.send_email,
    unsettled: await countUnsettled(substackCall(ctx), args.account, DRAFT_PUBLISH_ID, draftId(args.draft)),
  }),
  async execute(args, ctx): Promise<DraftPublishOutput> {
    return publishWithConsent(substackDraftPublish, args, ctx, substackCall(ctx))
  },
})
