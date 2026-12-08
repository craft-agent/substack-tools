import { MAX_IMAGE_BYTES, MAX_IMAGES } from "../images/limits"
import { substackCall } from "../substack/call"
import { defineTool } from "../tool"
import { REVISION_LENGTH } from "./revision"
import { describeUpdate } from "./update-facts"
import { gateUpdate } from "./update-plan"
import { resolveUpdate, updateTargets } from "./update-resolve"
import { DRAFT_UPDATE_ID, draftUpdateInput, draftUpdateOutput } from "./update-schemas"
import { updateDraft } from "./update-send"
import { MAX_MARKDOWN_LENGTH, MAX_SUBTITLE_LENGTH, MAX_TITLE_LENGTH } from "./write-schemas"

/** Changes the title, subtitle, body or audience of a draft in the account's own publication, as the draft was read. */
export const substackDraftUpdate = defineTool({
  id: DRAFT_UPDATE_ID,
  title: "Change a Substack draft",
  intent: "About to change a Substack draft",
  description:
    "Change a draft in the signed-in account's own Substack publication: its primary one, or the one `publication` names, which must be one the account is admin of. " +
    `\`draft\` is the draft's id and \`revision\` the one \`substack_draft_read\` \`view\` gave for it (${REVISION_LENGTH} hex characters): the draft is read again, and one that has changed since is refused as \`stale\`, with nothing written. ` +
    "Only the fields given change: `title` (not blank, at most " +
    `${MAX_TITLE_LENGTH} characters), \`subtitle\` (at most ${MAX_SUBTITLE_LENGTH}; blank clears it), \`markdown\` and \`audience\` (\`everyone\`, \`only_paid\`, \`founding\` or \`only_free\`), and at least one is required. ` +
    `A new \`markdown\` body (at most ${MAX_MARKDOWN_LENGTH.toLocaleString("en-US")} characters) replaces the whole old one, so start from the Markdown \`view\` gave and keep the comments \`<!-- substack-node:v1 … -->\` and \`<!-- substack-attrs:v1 … -->\` exactly as read. ` +
    "A body that would lose or alter a node the draft carries whole, or add one it did not have, is refused as `invalid_argument` with `details.reason` `kept_nodes_changed`; `replace_unsupported: true` lets them go, and only when the person said so. " +
    "Markdown that has no form in a Substack document is refused with `details.unconverted`. " +
    "A published post is refused: a person edits it on Substack. A scheduled draft is changed, and its release goes out with the change. Nothing is published, scheduled or emailed by the call itself. " +
    `A local image is an image tag alone in its paragraph whose path is absolute or starts with \`~/\`; it is read only from the \`upload_dirs\` directories (the working directory by default), as JPEG, PNG, GIF or WebP up to ${MAX_IMAGE_BYTES / 1024 / 1024} MiB each and ${MAX_IMAGES} for one call, and one that is refused refuses the call before anything is sent. ` +
    "The person is shown the publication, what the change does (and when a scheduled release goes out), the draft, each field that changes, the nodes a new body lets go or adds, each image and the start of the new body before the call runs, so a long body needs their agreement in the conversation first. " +
    "A call with a new body, a call on a scheduled draft and a call with a local image are asked every time; one whose prompt went stale fails as `stale`, to be called again. " +
    "`uncertain` means the draft may have been changed: the error says what a look afterwards showed, so read it with `substack_draft_read` `view`, and never change it again before a person has looked. Nothing is retried. " +
    "Each call that sends the change is one write against the account's daily cap; one that is refused is none.",
  toolset: "publishing",
  class: "overwrite",
  targets: (args, ctx) => updateTargets(args, ctx, substackCall(ctx)),
  gate: gateUpdate,
  describe: async (args, ctx) => describeUpdate(await resolveUpdate(args, ctx, substackCall(ctx))),
  input: draftUpdateInput,
  output: draftUpdateOutput,
  async execute(args, ctx) {
    return updateDraft(args, ctx, substackCall(ctx))
  },
})
