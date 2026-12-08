import { z } from "zod"
import { publicationSchema } from "../publication/schemas"
import { accountArgument, accountResult } from "../substack/page"
import { draftSchema, MAX_PUBLICATION_LENGTH } from "./schemas"

/** The id of the tool that creates a draft; the ledger of a write names its tool by it. */
export const DRAFT_CREATE_ID = "substack_draft_create"

/** Who may read a draft once it is published, as Substack names each. */
export const AUDIENCES = ["everyone", "only_paid", "founding", "only_free"] as const

/** The audience of a draft whose call names none. */
export const DEFAULT_AUDIENCE: Audience = "everyone"

/** The longest `title` the schema takes, in characters. */
export const MAX_TITLE_LENGTH = 280

/** The longest `subtitle` the schema takes, in characters. */
export const MAX_SUBTITLE_LENGTH = 400

/** The longest `markdown` the schema takes, in characters. */
export const MAX_MARKDOWN_LENGTH = 200_000

/** What a write of a draft says about what it did not do: it is the one sentence every such result carries. */
export const PRIVATE_DRAFT_NOTE = "The draft is private until a person publishes it; nothing was published or emailed."

/** The `publication` argument of a tool that writes to the account's own publication. */
export function publicationArgument() {
  return z
    .string()
    .max(MAX_PUBLICATION_LENGTH)
    .optional()
    .describe(
      "Which of the account's own publications to write to: its name, `name.substack.com`, its URL or its own domain. Left out, the account's primary publication. One the account is not admin of is refused.",
    )
}

/** The `markdown` argument of a tool that writes a draft's body. */
export function markdownArgument() {
  return z
    .string()
    .max(MAX_MARKDOWN_LENGTH)
    .describe(
      `The draft's body as Markdown, as \`substack_draft_read\` \`view\` gives one; not blank, at most ${MAX_MARKDOWN_LENGTH.toLocaleString("en-US")} characters. ` +
        "A local image is an image tag whose path is absolute or starts with `~/`, alone in its paragraph. " +
        "The comments `<!-- substack-node:v1 … -->` and `<!-- substack-attrs:v1 … -->` carry what Markdown cannot say and are kept exactly as read.",
    )
}

export const draftCreateInput = z.strictObject({
  account: accountArgument(),
  publication: publicationArgument(),
  title: z
    .string()
    .max(MAX_TITLE_LENGTH)
    .describe(`The draft's title; not blank, at most ${MAX_TITLE_LENGTH} characters. Spaces around it are dropped.`),
  subtitle: z
    .string()
    .max(MAX_SUBTITLE_LENGTH)
    .optional()
    .describe(
      `The draft's subtitle, at most ${MAX_SUBTITLE_LENGTH} characters. Left out or blank, the draft has none.`,
    ),
  markdown: markdownArgument(),
  audience: z
    .enum(AUDIENCES)
    .optional()
    .describe(
      "Who may read the draft once it is published: `everyone`, `only_paid`, `founding` or `only_free`. `everyone` when left out.",
    ),
})

export const draftCreateOutput = z.object({
  account: accountResult.describe("The label of the account that wrote."),
  publication: publicationSchema.describe("The publication the draft was created in."),
  draft: draftSchema.describe("The draft as Substack lists it now; `edit_url` opens it, for the person to open."),
  images: z.number().int().describe("How many image files were uploaded for the draft."),
  note: z.string().describe("What the call did not do: the draft is private and nothing was published or emailed."),
})

export type Audience = (typeof AUDIENCES)[number]
export type DraftCreateInput = z.infer<typeof draftCreateInput>
export type DraftCreateOutput = z.infer<typeof draftCreateOutput>
