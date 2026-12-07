import { z } from "zod"
import { cursorArgument, cursorResult, limitArgument } from "../substack/page"
import { postSchema } from "./shape"

/** The methods of the post read. */
export const POST_METHODS = ["archive", "view"] as const

/** The posts an archive page holds when `limit` is left out. */
export const DEFAULT_ARCHIVE_LIMIT = 10

/** The most posts an archive page may be asked for. */
export const MAX_ARCHIVE_LIMIT = 25

/** The most code points of a post's text `view` returns. */
export const MAX_TEXT = 30_000

/** The most links `view` returns. */
export const MAX_LINKS = 30

/** The longest `publication` the schema takes, in characters. */
const MAX_PUBLICATION_LENGTH = 300

/** The longest `post` the schema takes, in characters. */
const MAX_POST_LENGTH = 2000

/** The longest `query` the schema takes, in characters; the method cuts it shorter once its whitespace is folded. */
const MAX_QUERY_SCHEMA_LENGTH = 1000

const ARCHIVE = "Method `archive`: "
const ARCHIVE_REQUIRED = "Method `archive`, required: "
const VIEW = "Method `view`: "
const VIEW_REQUIRED = "Method `view`, required: "

export const postReadInput = z.strictObject({
  method: z
    .enum(POST_METHODS)
    .describe("What to read: `archive`, the posts of a publication, newest first; `view`, one post with its text."),
  account: z.string().optional().describe("The account's label; may be left out while only one account is set up."),
  publication: z
    .string()
    .max(MAX_PUBLICATION_LENGTH)
    .optional()
    .describe(
      `${ARCHIVE_REQUIRED}the publication to read: its name, \`name.substack.com\`, its URL, a link under \`open.substack.com/pub/\`, or its own domain. A \`@handle\` names a person and is refused.`,
    ),
  query: z
    .string()
    .max(MAX_QUERY_SCHEMA_LENGTH)
    .optional()
    .describe(`${ARCHIVE}search the archive for this text instead of listing it, 200 characters at most.`),
  limit: limitArgument(DEFAULT_ARCHIVE_LIMIT, MAX_ARCHIVE_LIMIT, ARCHIVE),
  cursor: cursorArgument(ARCHIVE),
  post: z
    .string()
    .max(MAX_POST_LENGTH)
    .optional()
    .describe(`${VIEW_REQUIRED}the post's URL as Substack links it, or its numeric id.`),
})

/** How a paid post's text stands against its length; null for a post open to everyone. */
const paywallSchema = z
  .object({
    ends_at_paywall: z
      .boolean()
      .nullable()
      .describe(
        "True when Substack cut the text at the paywall, false when it is about as long as the post, null when that cannot be told.",
      ),
    words_received: z.number().int().min(0).describe("The words of the text Substack sent, before the result cut it."),
    words: z
      .number()
      .int()
      .min(1)
      .nullable()
      .describe("The words of the whole post, null when Substack gives no count."),
  })
  .nullable()

/**
 * What the read returns. Every method fills the fields its name leads the
 * description of; the schema stays one flat object, since some harnesses
 * refuse a union at the root of a tool's output.
 */
export const postReadOutput = z.object({
  method: z.enum(POST_METHODS),
  account: z.string().describe("The label of the account that read."),
  note: z.string(),
  publication: z.string().optional().describe(`${ARCHIVE}the host that was read, such as \`name.substack.com\`.`),
  query: z
    .string()
    .nullable()
    .optional()
    .describe(`${ARCHIVE}the search the posts answer, null for the whole archive.`),
  posts: z.array(postSchema).optional().describe(`${ARCHIVE}the page of posts, newest first.`),
  cursor: cursorResult.optional().describe(`${ARCHIVE}the \`cursor\` of the next page, null when there is no more.`),
  post: postSchema.optional().describe(`${VIEW}the post, without its preview; its text is in \`text\`.`),
  publication_name: z
    .string()
    .nullable()
    .optional()
    .describe(`${VIEW}the name of the publication the post is in, null when Substack gives none.`),
  subscription: z
    .string()
    .nullable()
    .optional()
    .describe(
      `${VIEW}the account's membership of that publication in Substack's own words, null when Substack names none.`,
    ),
  text: z
    .string()
    .optional()
    .describe(`${VIEW}the body's text without markup, cut at ${MAX_TEXT.toLocaleString("en-US")} characters.`),
  links: z
    .array(z.string())
    .optional()
    .describe(`${VIEW}the \`http\` and \`https\` links in the body, ${MAX_LINKS} at most.`),
  body: z
    .enum(["full", "preview"])
    .optional()
    .describe(
      `${VIEW}\`full\` when Substack sent the body, \`preview\` when it sent none and \`text\` is only the post's preview. \`full\` does not say the whole post came: see \`paywall\`.`,
    ),
  paywall: paywallSchema
    .optional()
    .describe(
      `${VIEW}null for a post open to everyone; otherwise whether the text ends at the paywall, with the two counts it rests on.`,
    ),
  clipped: z
    .array(z.string())
    .optional()
    .describe(`${VIEW}the fields cut here: "publication_name", "subscription", "text" or "links".`),
})

export type PostReadInput = z.infer<typeof postReadInput>
export type PostReadOutput = z.infer<typeof postReadOutput>

/** The names of the output fields `archive` fills. */
type ArchiveFields = "account" | "note" | "publication" | "query" | "posts" | "cursor"

/** The names of the output fields `view` fills. */
type ViewFields =
  "account" | "note" | "post" | "publication_name" | "subscription" | "text" | "links" | "body" | "paywall" | "clipped"

/** The result of `archive`: the fields of `PostReadOutput` it always gives. */
export type ArchiveOutput = Required<Pick<PostReadOutput, ArchiveFields>> & { method: "archive" }

/** The result of `view`: the fields of `PostReadOutput` it always gives. */
export type ViewOutput = Required<Pick<PostReadOutput, ViewFields>> & { method: "view" }
