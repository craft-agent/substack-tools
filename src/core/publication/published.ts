import { isFiniteNumber, isRecord } from "../describe"
import { ToolError } from "../errors"
import { isPositiveInteger, shapePost } from "../posts/shape"
import type { SubstackCall } from "../substack/call"
import { failure } from "../substack/client-reply"
import { UNTRUSTED_NOTE } from "../substack/clip"
import type { CursorScope } from "../substack/cursor"
import { decodeOffset, nextOffsetCursor } from "../substack/offset"
import { namedPublication, ownPublication, publicationSummary, type OwnPublication } from "../substack/own-publication"
import { refuseForeignArguments } from "./arguments"
import { DEFAULT_PUBLISHED_LIMIT, type PublicationReadInput, type PublishedOutput, type PublishedPost } from "./schemas"

/**
 * The numbers a published post carries under these names in the
 * implementation this package replaces. They have not been seen in a real
 * reply, because the account the package was measured with has no published
 * post: a post with none of them gives an empty `stats`.
 */
export const POST_STAT_NAMES = [
  "views",
  "opens",
  "open_rate",
  "clicks",
  "click_rate",
  "signups",
  "subscribes",
  "shares",
  "likes",
  "email_sends",
  "delivered",
  "unsubscribes",
] as const

/** The most numbers a post's `stats` holds. */
const MAX_POST_STATS = 40

/** The names the post's own `stats` may add numbers under. */
const STAT_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/

/** The read name a cursor of `published` carries. */
const PUBLISHED_READ = "published"

/**
 * The numbers of a published post, under Substack's own names: those of
 * `POST_STAT_NAMES` the post carries, overlaid with the numbers of the post's
 * own `stats` object under names that read as one, at most `MAX_POST_STATS` in
 * all (the named ones first). A value that is not a finite number is dropped.
 */
export function postStats(raw: Record<string, unknown>): Record<string, number> {
  const stats: Record<string, number> = {}
  for (const name of POST_STAT_NAMES) {
    if (isFiniteNumber(raw[name])) stats[name] = raw[name]
  }
  if (!isRecord(raw.stats)) return stats
  for (const [key, value] of Object.entries(raw.stats)) {
    if (!STAT_KEY.test(key) || !isFiniteNumber(value)) continue
    if (!Object.hasOwn(stats, key) && Object.keys(stats).length >= MAX_POST_STATS) continue
    stats[key] = value
  }
  return stats
}

/** The request for one page: newest first, from `offset`. */
function publishedUrl(own: OwnPublication, offset: number, limit: number): string {
  const url = new URL(`${own.api}/post_management/published`)
  url.searchParams.set("offset", String(offset))
  url.searchParams.set("limit", String(limit))
  url.searchParams.set("order_by", "post_date")
  url.searchParams.set("order_direction", "desc")
  return url.toString()
}

function unexpectedReply(own: OwnPublication): ToolError {
  return failure(
    "upstream_error",
    "unexpected_reply",
    `The published posts of ${own.host} did not come back as a list of posts.`,
  )
}

/** Whether `value` is an integer from zero up. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
}

/** The posts, the total and whether it is capped in Substack's reply; `upstream_error` when it is not a list of posts with ids. */
function readReply(
  reply: unknown,
  own: OwnPublication,
): { posts: PublishedPost[]; total: number | null; capped: boolean | null } {
  if (!isRecord(reply) || !Array.isArray(reply.posts)) throw unexpectedReply(own)
  const posts = (reply.posts as unknown[]).map((item) => {
    if (!isRecord(item) || !isPositiveInteger(item.id)) throw unexpectedReply(own)
    return { ...shapePost(item), stats: postStats(item) }
  })
  return {
    posts,
    total: isCount(reply.total) ? reply.total : null,
    capped: typeof reply.isCapped === "boolean" ? reply.isCapped : null,
  }
}

/**
 * One page of the account's published posts, newest first, with their
 * numbers. A bad argument or cursor fails before any request. Finding the
 * publication (the profile) and reading its page are one read of the account.
 */
export async function readPublished(args: PublicationReadInput, call: SubstackCall): Promise<PublishedOutput> {
  refuseForeignArguments(args)
  const named = namedPublication(args.publication)
  const scope: CursorScope = { read: PUBLISHED_READ, args: { publication: named } }
  const offset = decodeOffset(args.cursor, scope)
  const limit = args.limit ?? DEFAULT_PUBLISHED_LIMIT

  const { account, result } = await call({ account: args.account, kind: "read" }, async (client) => {
    const own = await ownPublication(client, named)
    const reply = await client.get(publishedUrl(own, offset, limit))
    return { own, reply }
  })
  const { own } = result
  const { posts, total, capped } = readReply(result.reply, own)
  // A capped total is a floor, so reaching it does not end the pages: only a short page does.
  const more = posts.length >= limit && (total === null || capped === true || offset + posts.length < total)
  return {
    method: "published",
    account,
    publication: publicationSummary(own),
    total,
    total_capped: capped,
    posts,
    cursor: nextOffsetCursor(scope, offset, posts.length, more),
    note: UNTRUSTED_NOTE,
  }
}
