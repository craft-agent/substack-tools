import { z } from "zod"
import { publicationSchema } from "../publication/schemas"
import { accountArgument, accountResult, cursorArgument, cursorResult, limitArgument } from "../substack/page"

/** The methods of the drafts read. */
export const DRAFT_METHODS = ["list", "view", "prepublish"] as const

/** The drafts a `list` page holds when `limit` is left out. */
export const DEFAULT_DRAFT_LIMIT = 20

/** The most drafts a `list` page may be asked for. */
export const MAX_DRAFT_LIMIT = 50

/** The most entries `kept_types` of `view` holds. */
export const MAX_KEPT_TYPES = 50

/** The longest `publication` the schema takes, in characters. */
export const MAX_PUBLICATION_LENGTH = 300

/** The longest `draft` the schema takes, in characters. */
export const MAX_DRAFT_LENGTH = 20

const LIST = "Method `list`: "
const VIEW = "Method `view`: "
const PREPUBLISH = "Method `prepublish`: "

export const draftReadInput = z.strictObject({
  method: z
    .enum(DRAFT_METHODS)
    .describe(
      "What to read: `list`, the account's drafts with what each carries; `view`, one draft with its body as Markdown; `prepublish`, Substack's own checks of one draft.",
    ),
  account: accountArgument(),
  publication: z
    .string()
    .max(MAX_PUBLICATION_LENGTH)
    .optional()
    .describe(
      "Which of the account's own publications to read: its name, `name.substack.com`, its URL or its own domain. Left out, the account's primary publication. One the account is not admin of is refused.",
    ),
  limit: limitArgument(DEFAULT_DRAFT_LIMIT, MAX_DRAFT_LIMIT, LIST),
  cursor: cursorArgument(LIST),
  draft: z
    .string()
    .max(MAX_DRAFT_LENGTH)
    .optional()
    .describe("Methods `view` and `prepublish`, required: the draft's id, as digits."),
})

/** One draft; a field Substack does not give is null. */
export const draftSchema = z.object({
  id: z.number().int().describe("Substack's id of the draft."),
  title: z.string().nullable().describe("The draft's title, null when it has none."),
  subtitle: z
    .string()
    .nullable()
    .describe("The draft's subtitle; null when it has none, and in a list, whose rows carry none."),
  audience: z.string().nullable().describe("Who may read it once published, such as `everyone` or `only_paid`."),
  type: z.string().nullable().describe("The kind of post, such as `newsletter`."),
  created: z
    .string()
    .nullable()
    .describe("When the draft was created, ISO 8601 in UTC; null in a list, whose rows carry no such time."),
  updated: z.string().nullable().describe("When the draft was last changed, ISO 8601 in UTC."),
  scheduled_for: z
    .string()
    .nullable()
    .describe(
      "When Substack will release the draft, ISO 8601 in UTC; null when it is not scheduled or Substack does not say here.",
    ),
  emails_on_release: z
    .boolean()
    .nullable()
    .describe("Whether releasing the draft emails subscribers, null when Substack does not say."),
  edit_url: z.string().describe("The link that opens the draft in Substack's editor, for the person to open."),
  clipped: z.array(z.string()).describe('The fields that were cut: "title", "subtitle", "audience" or "type".'),
})

/** One of Substack's pre-publish checks: the name it gives and what else it says. */
export const checkSchema = z.object({
  identifier: z.string().nullable().describe("Substack's name for the check, null when it gives none."),
  details: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .describe("What else the check says, under Substack's own names; empty when it says nothing more."),
})

/**
 * What the read returns. Every method fills the fields its name leads the
 * description of; the schema stays one flat object, since some harnesses
 * refuse a union at the root of a tool's output.
 */
export const draftReadOutput = z.object({
  method: z.enum(DRAFT_METHODS),
  account: accountResult,
  publication: publicationSchema,
  note: z.string(),
  drafts: z.array(draftSchema).optional().describe(`${LIST}the page of drafts.`),
  cursor: cursorResult.optional().describe(`${LIST}the \`cursor\` of the next page, null when there is no more.`),
  info: draftSchema.optional().describe(`${VIEW}the draft, with the fields \`list\` gives.`),
  revision: z
    .string()
    .optional()
    .describe(
      `${VIEW}the draft's state as a short hash; a tool that changes the draft must be given it, and it changes whenever the title, subtitle, body, audience, email setting or schedule does.`,
    ),
  markdown: z
    .string()
    .optional()
    .describe(
      `${VIEW}the draft's body as Markdown. Comments of the form \`<!-- substack-node:v1 … -->\` and \`<!-- substack-attrs:v1 … -->\` are markers that carry what Markdown cannot say; they belong to the body.`,
    ),
  omitted_blocks: z
    .number()
    .int()
    .optional()
    .describe(`${VIEW}how many blocks at the end of the body were left out of \`markdown\`; 0 when none were.`),
  kept: z
    .number()
    .int()
    .optional()
    .describe(`${VIEW}how many nodes of the whole body \`markdown\` carries in \`substack-node\` markers.`),
  kept_types: z
    .array(z.string())
    .optional()
    .describe(`${VIEW}the type of each node counted by \`kept\`, in order; at most ${MAX_KEPT_TYPES}.`),
  draft: z.number().int().optional().describe(`${PREPUBLISH}the id of the draft that was checked.`),
  errors: z
    .array(checkSchema)
    .optional()
    .describe(`${PREPUBLISH}the checks Substack reports as errors; empty when it found none.`),
  suggestions: z
    .array(checkSchema)
    .optional()
    .describe(`${PREPUBLISH}the checks Substack reports as suggestions; empty when it has none.`),
  clipped: z
    .array(z.string())
    .optional()
    .describe(
      `${PREPUBLISH}"errors" and "suggestions" when a list was cut or a text in it was. ${VIEW}"markdown" when blocks were left out and "kept_types" when that list was cut or an entry was.`,
    ),
})

export type DraftReadInput = z.infer<typeof draftReadInput>
export type DraftReadOutput = z.infer<typeof draftReadOutput>

/** One draft of `list`, as `draftSchema` describes it. */
export type Draft = z.infer<typeof draftSchema>

/** One check of `prepublish`, as `checkSchema` describes it. */
export type Check = z.infer<typeof checkSchema>

/** The names of the output fields every method fills. */
type CommonFields = "account" | "note" | "publication"

/** The result of `list`: the fields of `DraftReadOutput` it always gives. */
export type ListOutput = Required<Pick<DraftReadOutput, CommonFields | "drafts" | "cursor">> & { method: "list" }

/** The result of `view`: the fields of `DraftReadOutput` it always gives. */
export type ViewOutput = Required<
  Pick<
    DraftReadOutput,
    CommonFields | "info" | "revision" | "markdown" | "omitted_blocks" | "kept" | "kept_types" | "clipped"
  >
> & { method: "view" }

/** The result of `prepublish`: the fields of `DraftReadOutput` it always gives. */
export type PrepublishOutput = Required<
  Pick<DraftReadOutput, CommonFields | "draft" | "errors" | "suggestions" | "clipped">
> & { method: "prepublish" }
