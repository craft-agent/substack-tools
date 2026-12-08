import { inboxReadInput, type InboxReadInput } from "./schemas"

/** Fixtures the inbox read tests share: replies shaped like Substack's, with made-up content. */

/** The first page of the inbox, as the request is written. */
export const INBOX = "https://substack.com/api/v1/inbox/top?inboxType=inbox&surface=inbox_all&limit=20"

/** The tool's arguments as a harness would send them, checked by the input schema. */
export function inboxArgs(parts: Record<string, unknown> = {}): InboxReadInput {
  return inboxReadInput.parse(parts)
}

/** A publication as the inbox lists it; `parts` replace or add keys. */
export function inboxPublication(id: number, parts: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    name: `Newsletter ${id}`,
    subdomain: `news${id}`,
    custom_domain: null,
    author_id: 7,
    ...parts,
  }
}

/**
 * An inbox reply around `posts`; `parts` replace or add keys. It lists the
 * publication 99, which `archiveItem` posts are in, and ends the pages.
 */
export function inboxReply(posts: unknown[], parts: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    posts,
    publications: [inboxPublication(99)],
    more: false,
    cursor: "",
    inboxItems: [{ type: "post", post_id: 1 }],
    postReactions: {},
    savedPosts: {},
    referringPubByPostId: {},
    ...parts,
  }
}
