import { z } from "zod"
import { publicationSchema } from "../publication/schemas"
import { accountArgument, accountResult } from "../substack/page"
import { REVISION_LENGTH } from "./revision"
import { MAX_DRAFT_LENGTH } from "./schemas"
import { MAX_REVISION_LENGTH } from "./update-schemas"
import { publicationArgument } from "./write-schemas"

/** The id of the tool that publishes a draft; the ledger of a write names its tool by it. */
export const DRAFT_PUBLISH_ID = "substack_draft_publish"

export const draftPublishInput = z.strictObject({
  account: accountArgument(),
  publication: publicationArgument(),
  draft: z
    .string()
    .max(MAX_DRAFT_LENGTH)
    .describe("The id of the draft to publish, as digits, as `substack_draft_read` `view` takes it."),
  revision: z
    .string()
    .max(MAX_REVISION_LENGTH)
    .describe(
      `The \`revision\` \`substack_draft_read\` \`view\` gave for this draft: ${REVISION_LENGTH} lowercase hex characters. A draft that has changed since is refused as \`stale\`.`,
    ),
  send_email: z
    .boolean()
    .describe(
      "Whether Substack emails the post to the publication's subscribers, as well as putting it on the web. An email cannot be recalled, so it must be given, and it is the person's to decide.",
    ),
})

export const draftPublishOutput = z.object({
  account: accountResult.describe("The label of the account that wrote."),
  publication: publicationSchema.describe("The publication the post is in."),
  post: z
    .object({
      id: z.number().int().describe("Substack's id of the post: the draft's id."),
      slug: z.string().nullable().describe("The post's slug, when Substack gave one."),
      url: z
        .string()
        .nullable()
        .describe("The post's public link, when Substack gave one or it can be made from its slug."),
    })
    .describe("The post the draft became."),
  email_requested: z.boolean().describe("Whether the call asked Substack to email the post to subscribers."),
  note: z
    .string()
    .describe("What the call did: the post is public, whether an email was asked for, and that neither can be undone."),
})

export type DraftPublishInput = z.infer<typeof draftPublishInput>
export type DraftPublishOutput = z.infer<typeof draftPublishOutput>
