import { draftReadInput, type DraftReadInput } from "./schemas"

/** Fixtures the drafts read tests share: replies shaped like Substack's, with made-up content. */

/** The API of the publication `ann`, whose subdomain every request goes to. */
export const API = "https://ann.substack.com/api/v1"

/** The list of drafts of `ann` without its query. */
export const DRAFTS = `${API}/drafts`

/** The first page of `list` with its default limit, as the request is written. */
export const FIRST_PAGE = `${DRAFTS}?filter=draft&offset=0&limit=20`

/** The page of `list` from `offset` with `limit`, as the request is written. */
export function pageUrl(offset: number, limit = 20): string {
  return `${DRAFTS}?filter=draft&offset=${offset}&limit=${limit}`
}

/** The checks of the draft `id` of `ann`, as the request is written. */
export function prepublishUrl(id: number): string {
  return `${DRAFTS}/${id}/prepublish`
}

/** The tool's arguments for `list` as a harness would send them, checked by the input schema. */
export function listArgs(parts: Record<string, unknown> = {}): DraftReadInput {
  return draftReadInput.parse({ method: "list", ...parts })
}

/** The draft `id` of `ann`, as the request is written. */
export function viewUrl(id: number): string {
  return `${DRAFTS}/${id}`
}

/** The tool's arguments for `view` as a harness would send them, checked by the input schema. */
export function viewArgs(parts: Record<string, unknown> = {}): DraftReadInput {
  return draftReadInput.parse({ method: "view", draft: "7", ...parts })
}

/** The tool's arguments for `prepublish` as a harness would send them, checked by the input schema. */
export function prepublishArgs(parts: Record<string, unknown> = {}): DraftReadInput {
  return draftReadInput.parse({ method: "prepublish", draft: "7", ...parts })
}

/**
 * A draft as Substack lists it, with the keys measured on a draft that is not
 * scheduled (so no `postSchedules`) and made-up content. A row of the list has
 * no `draft_subtitle` and no `draft_created_at`, even where the draft itself
 * has both. `parts` replace or add keys.
 */
export function draftItem(id: number, parts: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    uuid: `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`,
    draft_title: `Draft ${id}`,
    draft_updated_at: "2026-12-05T09:30:00.000Z",
    audience: "everyone",
    type: "newsletter",
    is_published: false,
    should_send_email: true,
    post_date: null,
    title: null,
    slug: null,
    section_id: null,
    section_name: null,
    email_sent_at: null,
    publication_id: 99,
    comment_count: 0,
    reaction_count: 0,
    ...parts,
  }
}

/**
 * A reply of one draft: `draftItem` with `body` as its `draft_body`, exactly as
 * given (Substack sends a document as a JSON string). `parts` replace or add keys.
 */
export function draftReply(id: number, body: unknown, parts: Record<string, unknown> = {}): Record<string, unknown> {
  return draftItem(id, { draft_body: body, ...parts })
}

/** A reply of the drafts as measured: `posts` and the paging fields; `parts` replace or add keys. */
export function draftsReply(items: unknown[], parts: Record<string, unknown> = {}): Record<string, unknown> {
  return { posts: items, hasMore: false, nextCursor: null, ...parts }
}

/**
 * A reply of the pre-publish checks in the shape measured: no errors and one
 * suggestion. The identifier is made up. `parts` replace or add keys.
 */
export function prepublishReply(parts: Record<string, unknown> = {}): Record<string, unknown> {
  return { errors: [], suggestions: [{ identifier: "add_subtitle" }], ...parts }
}
