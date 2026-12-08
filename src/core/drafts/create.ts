import { MAX_IMAGE_BYTES, MAX_IMAGES } from "../images/limits"
import { substackCall } from "../substack/call"
import { defineTool } from "../tool"
import { gateCreate } from "./create-plan"
import { createDraft } from "./create-send"
import { createTargets, resolveCreate } from "./create-resolve"
import { describeCreate } from "./write-facts"
import {
  DRAFT_CREATE_ID,
  MAX_MARKDOWN_LENGTH,
  MAX_SUBTITLE_LENGTH,
  MAX_TITLE_LENGTH,
  draftCreateInput,
  draftCreateOutput,
} from "./write-schemas"

/** Creates a private draft in the account's own publication, with the local images its Markdown names. */
export const substackDraftCreate = defineTool({
  id: DRAFT_CREATE_ID,
  title: "Create a Substack draft",
  intent: "About to create a private draft on Substack",
  description:
    "Create a draft in the signed-in account's own Substack publication: its primary one, or the one `publication` names, which must be one the account is admin of. " +
    "The draft is private until a person publishes it in Substack's editor; nothing is published or emailed, and the result's `draft.edit_url` is for the person to open. " +
    `\`title\` is required (at most ${MAX_TITLE_LENGTH} characters), \`subtitle\` optional (at most ${MAX_SUBTITLE_LENGTH}), and both are trimmed. ` +
    `\`markdown\` is the body (required, at most ${MAX_MARKDOWN_LENGTH.toLocaleString("en-US")} characters) as \`substack_draft_read\` \`view\` gives it: the comments \`<!-- substack-node:v1 … -->\` and \`<!-- substack-attrs:v1 … -->\` must be kept exactly as read. ` +
    "Markdown that has no form in a Substack document (HTML other than node markers, an image inside a line of text, a link title) is refused with `details.unconverted`. " +
    "`audience` is `everyone` (the default), `only_paid`, `founding` or `only_free`. " +
    `A local image is an image tag alone in its paragraph whose path is absolute or starts with \`~/\`; it is read only from the \`upload_dirs\` directories (the working directory by default), as JPEG, PNG, GIF or WebP up to ${MAX_IMAGE_BYTES / 1024 / 1024} MiB each and ${MAX_IMAGES} for one call, and one that is refused refuses the call before anything is sent. ` +
    "The person is shown the publication, the title, the audience, the body's length, each image and the start of the body before the call runs, so a long body needs their agreement in the conversation first; a call with a local image is asked every time, and one whose prompt went stale fails as `stale`, to be called again. " +
    "`uncertain` means the draft may have been created: the error says what a look afterwards showed, so read the drafts with `substack_draft_read` `list`, and never create it again before a person has looked. Nothing is retried. " +
    "Each call is one write against the account's daily cap.",
  toolset: "publishing",
  class: "add",
  targets: (args, ctx) => createTargets(args, ctx, substackCall(ctx)),
  gate: gateCreate,
  describe: async (args, ctx) => describeCreate(args, await resolveCreate(args, ctx, substackCall(ctx))),
  input: draftCreateInput,
  output: draftCreateOutput,
  async execute(args, ctx) {
    return createDraft(args, ctx, substackCall(ctx))
  },
})
