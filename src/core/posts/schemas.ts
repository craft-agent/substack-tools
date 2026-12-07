import { z } from "zod"
import { cursorArgument, cursorResult, limitArgument } from "../substack/page"
import { postSchema } from "./shape"

/** The methods of the post read. */
export const POST_METHODS = ["archive"] as const

/** The posts an archive page holds when `limit` is left out. */
export const DEFAULT_ARCHIVE_LIMIT = 10

/** The most posts an archive page may be asked for. */
export const MAX_ARCHIVE_LIMIT = 25

/** The longest `publication` the schema takes, in characters. */
const MAX_PUBLICATION_LENGTH = 300

/** The longest `query` the schema takes, in characters; the method cuts it shorter once its whitespace is folded. */
const MAX_QUERY_SCHEMA_LENGTH = 1000

const ARCHIVE = "Method `archive`: "
const ARCHIVE_REQUIRED = "Method `archive`, required: "

export const postReadInput = z.strictObject({
  method: z.enum(POST_METHODS).describe("What to read: `archive`, the posts of a publication, newest first."),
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
})

export const postReadOutput = z.object({
  method: z.enum(POST_METHODS),
  account: z.string().describe("The label of the account that read."),
  publication: z.string().describe("The host that was read, such as `name.substack.com`."),
  query: z.string().nullable().describe("The search the posts answer, null for the whole archive."),
  posts: z.array(postSchema),
  cursor: cursorResult,
  note: z.string(),
})

export type PostReadInput = z.infer<typeof postReadInput>
export type PostReadOutput = z.infer<typeof postReadOutput>
