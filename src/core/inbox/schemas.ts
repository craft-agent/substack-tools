import { z } from "zod"
import { postSchema } from "../posts/shape"
import { cursorArgument, cursorResult } from "../substack/page"

export const inboxReadInput = z.strictObject({
  account: z.string().optional().describe("The account's label; may be left out while only one account is set up."),
  cursor: cursorArgument(),
})

/** One post of the inbox: a post as an archive lists it, with the publication it is in. */
export const inboxPostSchema = postSchema.extend({
  publication_name: z
    .string()
    .nullable()
    .describe("The name of the publication the post is in, null when Substack gives none."),
  publication: z
    .string()
    .nullable()
    .describe(
      "The host of that publication, such as `name.substack.com` or its own domain; null when it is not known.",
    ),
  clipped: z
    .array(z.string())
    .describe(
      'The fields that were cut: "title", "subtitle", "preview", "audience", "type", "authors" or "publication_name".',
    ),
})

/** What the inbox read returns: one page of posts. */
export const inboxReadOutput = z.object({
  account: z.string().describe("The label of the account that read."),
  posts: z.array(inboxPostSchema).describe("The page of posts, in Substack's order."),
  cursor: cursorResult,
  note: z.string(),
})

export type InboxReadInput = z.infer<typeof inboxReadInput>
export type InboxReadOutput = z.infer<typeof inboxReadOutput>
export type InboxPost = z.infer<typeof inboxPostSchema>
