import { z } from "zod"
import { publicationSchema } from "../publication/schemas"
import { accountArgument, accountResult } from "../substack/page"
import { REVISION_LENGTH } from "./revision"
import { draftSchema, MAX_DRAFT_LENGTH } from "./schemas"
import {
  AUDIENCES,
  MAX_SUBTITLE_LENGTH,
  MAX_TITLE_LENGTH,
  markdownArgument,
  publicationArgument,
} from "./write-schemas"

/** The id of the tool that changes a draft; the ledger of a write names its tool by it. */
export const DRAFT_UPDATE_ID = "substack_draft_update"

/** The longest `revision` the schema takes, in characters; the plan refuses any form but `REVISION_LENGTH` hex ones. */
export const MAX_REVISION_LENGTH = 64

export const draftUpdateInput = z.strictObject({
  account: accountArgument(),
  publication: publicationArgument(),
  draft: z
    .string()
    .max(MAX_DRAFT_LENGTH)
    .describe("The id of the draft to change, as digits, as `substack_draft_read` `view` takes it."),
  revision: z
    .string()
    .max(MAX_REVISION_LENGTH)
    .describe(
      `The \`revision\` \`substack_draft_read\` \`view\` gave for this draft: ${REVISION_LENGTH} lowercase hex characters. A draft that has changed since is refused as \`stale\`.`,
    ),
  title: z
    .string()
    .max(MAX_TITLE_LENGTH)
    .optional()
    .describe(
      `The draft's new title; not blank, at most ${MAX_TITLE_LENGTH} characters. Spaces around it are dropped. Left out, the title is not changed.`,
    ),
  subtitle: z
    .string()
    .max(MAX_SUBTITLE_LENGTH)
    .optional()
    .describe(
      `The draft's new subtitle, at most ${MAX_SUBTITLE_LENGTH} characters. Blank (\`""\`) clears it. Left out, the subtitle is not changed.`,
    ),
  markdown: markdownArgument()
    .optional()
    .describe(
      "The draft's new body as Markdown, replacing the whole old one: start from the Markdown `substack_draft_read` `view` gave and keep every `<!-- substack-node:v1 … -->` and `<!-- substack-attrs:v1 … -->` comment exactly as read. Not blank. Left out, the body is not changed.",
    ),
  audience: z
    .enum(AUDIENCES)
    .optional()
    .describe(
      "Who may read the draft once it is published: `everyone`, `only_paid`, `founding` or `only_free`. Left out, the audience is not changed.",
    ),
  replace_unsupported: z
    .boolean()
    .optional()
    .describe(
      "With `markdown` only: `true` lets the new body lose or alter the nodes the draft carries whole in `substack-node` comments, or add ones it did not have. Only when the person said those blocks may go.",
    ),
})

export const draftUpdateOutput = z.object({
  account: accountResult.describe("The label of the account that wrote."),
  publication: publicationSchema.describe("The publication the draft is in."),
  draft: draftSchema.describe(
    "The draft as Substack gives it after the change; `edit_url` opens it, for the person to open.",
  ),
  images: z.number().int().describe("How many image files were uploaded for the draft."),
  note: z
    .string()
    .describe(
      "What the call did not do: nothing was published or emailed by it; and when the draft is scheduled, what that means.",
    ),
})

export type DraftUpdateInput = z.infer<typeof draftUpdateInput>
export type DraftUpdateOutput = z.infer<typeof draftUpdateOutput>
