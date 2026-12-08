import { z } from "zod"
import { postSchema } from "../posts/shape"
import { accountArgument, accountResult, cursorArgument, cursorResult, limitArgument } from "../substack/page"

/** The methods of the publication read. */
export const PUBLICATION_METHODS = ["published", "stats"] as const

/** The posts a `published` page holds when `limit` is left out. */
export const DEFAULT_PUBLISHED_LIMIT = 20

/** The most posts a `published` page may be asked for. */
export const MAX_PUBLISHED_LIMIT = 50

/** The longest `publication` the schema takes, in characters. */
const MAX_PUBLICATION_LENGTH = 300

const PUBLISHED = "Method `published`: "
const STATS = "Method `stats`: "

export const publicationReadInput = z.strictObject({
  method: z
    .enum(PUBLICATION_METHODS)
    .describe(
      "What to read: `published`, the account's published posts with their numbers, newest first; `stats`, the publication's own numbers.",
    ),
  account: accountArgument(),
  publication: z
    .string()
    .max(MAX_PUBLICATION_LENGTH)
    .optional()
    .describe(
      "Which of the account's own publications to read: its name, `name.substack.com`, its URL or its own domain. Left out, the account's primary publication. One the account is not admin of is refused.",
    ),
  limit: limitArgument(DEFAULT_PUBLISHED_LIMIT, MAX_PUBLISHED_LIMIT, PUBLISHED),
  cursor: cursorArgument(PUBLISHED),
})

/** The publication a result is about. */
export const publicationSchema = z
  .object({
    name: z.string().nullable().describe("The publication's name, null when Substack gives none."),
    host: z.string().describe("Its public host: its own domain when it has one, else `name.substack.com`."),
    role: z.string().describe("The account's role in it, as Substack words it."),
  })
  .describe("The publication that was read.")

/** One published post: a post as an archive lists it, with its numbers. */
export const publishedPostSchema = postSchema.extend({
  stats: z
    .record(z.string(), z.number())
    .describe(
      "The post's numbers under Substack's own names, such as `views` or `opens`; empty when Substack gives none.",
    ),
})

/** The numbers of a publication; each is null when Substack gives none or another kind of value. */
const statsSchema = z.object({
  subscribers: z.number().nullable().describe("The publication's subscribers."),
  email_subscribers: z.number().nullable().describe("The subscribers who get its emails."),
  email_subscribers_last_30_days: z.number().nullable().describe("The email subscribers gained in the last 30 days."),
  app_subscribers: z.number().nullable().describe("The subscribers who use the app."),
  app_subscribers_last_30_days: z.number().nullable().describe("The app subscribers gained in the last 30 days."),
  open_rate: z.number().nullable().describe("The open rate, as Substack gives it."),
  open_rate_change: z.number().nullable().describe("How the open rate changed, as Substack gives it."),
  pledges: z.number().nullable().describe("The pledges to the publication."),
  pledges_amount: z.number().nullable().describe("The amount pledged, as Substack gives it."),
  pledge_currency: z.string().nullable().describe("The currency of the pledges, as Substack names it."),
  bestseller: z.boolean().nullable().describe("Whether Substack marks the publication a bestseller."),
})

/**
 * What the read returns. Every method fills the fields its name leads the
 * description of; the schema stays one flat object, since some harnesses
 * refuse a union at the root of a tool's output.
 */
export const publicationReadOutput = z.object({
  method: z.enum(PUBLICATION_METHODS),
  account: accountResult,
  publication: publicationSchema,
  note: z.string(),
  total: z
    .number()
    .int()
    .min(0)
    .nullable()
    .optional()
    .describe(`${PUBLISHED}the number of published posts, null when Substack gives none.`),
  total_capped: z
    .boolean()
    .nullable()
    .optional()
    .describe(
      `${PUBLISHED}true when Substack stopped counting at a cap, so there may be more than \`total\`; null when it says nothing.`,
    ),
  posts: z.array(publishedPostSchema).optional().describe(`${PUBLISHED}the page of posts, newest first.`),
  cursor: cursorResult.optional().describe(`${PUBLISHED}the \`cursor\` of the next page, null when there is no more.`),
  stats: statsSchema.optional().describe(`${STATS}the publication's numbers, as Substack gives them.`),
})

export type PublicationReadInput = z.infer<typeof publicationReadInput>
export type PublicationReadOutput = z.infer<typeof publicationReadOutput>

/** One post of `published`, as `publishedPostSchema` describes it. */
export type PublishedPost = z.infer<typeof publishedPostSchema>

/** The numbers `stats` gives. */
export type PublicationStats = z.infer<typeof statsSchema>

/** The names of the output fields every method fills. */
type CommonFields = "account" | "note" | "publication"

/** The result of `published`: the fields of `PublicationReadOutput` it always gives. */
export type PublishedOutput = Required<
  Pick<PublicationReadOutput, CommonFields | "total" | "total_capped" | "posts" | "cursor">
> & {
  method: "published"
}

/** The result of `stats`: the fields of `PublicationReadOutput` it always gives. */
export type StatsOutput = Required<Pick<PublicationReadOutput, CommonFields | "stats">> & { method: "stats" }
