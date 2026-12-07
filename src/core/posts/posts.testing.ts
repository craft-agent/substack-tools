import { Buffer } from "node:buffer"
import { postReadInput, type PostReadInput } from "./schemas"

/** Fixtures the post read tests share: replies shaped like Substack's, with made-up content. */

/** The archive of the publication `ann`, without its query. */
export const ARCHIVE = "https://ann.substack.com/api/v1/archive"

/** The tool's arguments for `archive` of `ann` as a harness would send them, checked by the input schema. */
export function archiveArgs(parts: Record<string, unknown> = {}): PostReadInput {
  return postReadInput.parse({ method: "archive", publication: "ann", ...parts })
}

/** What an archive item holds that a test may change. */
export type ArchiveItemParts = Record<string, unknown>

/** An archive item as Substack lists a post; `parts` replace or add keys. */
export function archiveItem(id: number, parts: ArchiveItemParts = {}): Record<string, unknown> {
  return {
    id,
    title: `Post ${id}`,
    subtitle: `About post ${id}`,
    slug: `post-${id}`,
    canonical_url: `https://ann.substack.com/p/post-${id}`,
    post_date: "2026-12-04T18:41:55.342Z",
    audience: "everyone",
    type: "newsletter",
    wordcount: 1200,
    description: `Description of post ${id}`,
    truncated_body_text: `The start of post ${id}.`,
    publishedBylines: [{ id: 7, name: "Ann Example", handle: "annexample" }],
    reaction_count: 12,
    comment_count: 3,
    restacks: 1,
    section_slug: null,
    body_html: null,
    publication_id: 99,
    ...parts,
  }
}

/** An archive reply; `nextCursor` is left out of it when there is none. */
export function archiveReply(items: unknown[], nextCursor?: string): { posts: unknown[]; nextCursor?: string } {
  return nextCursor === undefined ? { posts: items } : { posts: items, nextCursor }
}

/** Substack's own cursor of a plain archive, as it looks: base64 of a date. */
export const DATE_CURSOR = Buffer.from('{"post_date":"2026-11-30T19:37:49.522011Z"}').toString("base64")

/** Substack's own cursor of a search, as it looks: base64 of an offset. */
export const OFFSET_CURSOR = Buffer.from('{"offset":2}').toString("base64")
