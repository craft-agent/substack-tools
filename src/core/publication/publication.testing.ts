import { archiveItem } from "../posts/posts.testing"
import { fakeCall, type FakeCall } from "../substack/call.testing"
import { PROFILE_URL } from "../substack/client"
import { ownProfile } from "../substack/own-publication.testing"
import { publicationReadInput, type PublicationReadInput } from "./schemas"

/** Fixtures the publication read tests share: replies shaped like Substack's, with made-up content. */

/** The API of the publication `ann`, whose subdomain every request goes to. */
export const API = "https://ann.substack.com/api/v1"

/** The list of published posts of `ann` without its query. */
export const PUBLISHED = `${API}/post_management/published`

/** The first page of `published` with its default limit, as the request is written. */
export const FIRST_PAGE = `${PUBLISHED}?offset=0&limit=20&order_by=post_date&order_direction=desc`

/** The page of `published` from `offset` with `limit`, as the request is written. */
export function pageUrl(offset: number, limit = 20): string {
  return `${PUBLISHED}?offset=${offset}&limit=${limit}&order_by=post_date&order_direction=desc`
}

/** The summary of the publication `ann`. */
export const SUMMARY = `${API}/publish-dashboard/summary`

/** The tool's arguments for `published` as a harness would send them, checked by the input schema. */
export function publishedArgs(parts: Record<string, unknown> = {}): PublicationReadInput {
  return publicationReadInput.parse({ method: "published", ...parts })
}

/** The tool's arguments for `stats` as a harness would send them, checked by the input schema. */
export function statsArgs(parts: Record<string, unknown> = {}): PublicationReadInput {
  return publicationReadInput.parse({ method: "stats", ...parts })
}

/**
 * A published post as Substack lists it: an archive item with `views` and a
 * `stats` object. The names of its numbers are the reference implementation's,
 * not measured: the account the package was measured with has no published
 * post. `parts` replace or add keys.
 */
export function publishedItem(id: number, parts: Record<string, unknown> = {}): Record<string, unknown> {
  return archiveItem(id, { views: 120, stats: { opens: 80 }, ...parts })
}

/** A reply of the published posts, as measured: `posts` and the paging fields; `parts` replace or add keys. */
export function publishedReply(posts: unknown[], parts: Record<string, unknown> = {}): Record<string, unknown> {
  return { posts, total: posts.length, offset: 0, limit: 20, isCapped: false, ...parts }
}

/** A reply of the summary with the eleven keys measured, with made-up values; `parts` replace or add keys. */
export function summaryReply(parts: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    subscribers: 1234,
    totalEmail: 1100,
    totalEmailLast30Days: 42,
    appSubscribers: 134,
    appSubscribersLast30Days: 7,
    openRate: 48.5,
    openRateDiff: -1.5,
    numPledges: 12,
    pledgesAmount: 6000,
    pledgeCurrency: "usd",
    isBestseller: false,
    ...parts,
  }
}

/**
 * A fake call whose client answers the profile with `profile` (an admin of
 * `ann` by default) and every other read with `answer(url)`.
 */
export function publicationCall(
  answer: (url: URL) => unknown,
  profile: unknown = ownProfile(),
  account?: string,
): FakeCall {
  return fakeCall((url) => (String(url) === PROFILE_URL ? profile : answer(url)), account)
}
