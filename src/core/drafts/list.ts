import { isRecord } from "../describe"
import type { ToolError } from "../errors"
import { isPositiveInteger } from "../posts/shape"
import type { SubstackCall } from "../substack/call"
import { failure } from "../substack/client-reply"
import { UNTRUSTED_NOTE } from "../substack/clip"
import type { CursorScope } from "../substack/cursor"
import { decodeOffset, nextOffsetCursor } from "../substack/offset"
import { namedPublication, ownPublication, publicationSummary, type OwnPublication } from "../substack/own-publication"
import { refuseForeignArguments } from "./arguments"
import { DEFAULT_DRAFT_LIMIT, type DraftReadInput, type ListOutput } from "./schemas"
import { shapeDraft } from "./shape"

/** The read name a cursor of `list` carries. */
const DRAFTS_READ = "drafts"

/** What a page of drafts is read from: the draft items and, when Substack says, whether more follow. */
type DraftsPage = { items: Record<string, unknown>[]; hasMore: boolean | null }

/** The request for one page of drafts, from `offset`. */
function draftsUrl(own: OwnPublication, offset: number, limit: number): string {
  const url = new URL(`${own.api}/drafts`)
  url.searchParams.set("filter", "draft")
  url.searchParams.set("offset", String(offset))
  url.searchParams.set("limit", String(limit))
  return url.toString()
}

function unexpectedReply(own: OwnPublication): ToolError {
  return failure(
    "upstream_error",
    "unexpected_reply",
    `The drafts of ${own.host} did not come back as a list of drafts.`,
  )
}

/**
 * The drafts of Substack's reply: an object whose `posts` is a list, or a bare
 * list; `upstream_error` when it is neither or an item has no id.
 */
function readReply(reply: unknown, own: OwnPublication): DraftsPage {
  const list = Array.isArray(reply) ? reply : isRecord(reply) ? reply.posts : undefined
  if (!Array.isArray(list)) throw unexpectedReply(own)
  const items = (list as unknown[]).map((item) => {
    if (!isRecord(item) || !isPositiveInteger(item.id)) throw unexpectedReply(own)
    return item
  })
  return { items, hasMore: isRecord(reply) ? reply.hasMore === true : null }
}

/**
 * One page of the account's drafts. A bad argument or cursor fails before any
 * request. Finding the publication (the profile) and reading its page are one
 * read of the account.
 */
export async function readDrafts(args: DraftReadInput, call: SubstackCall): Promise<ListOutput> {
  refuseForeignArguments(args)
  const named = namedPublication(args.publication)
  const scope: CursorScope = { read: DRAFTS_READ, args: { publication: named } }
  const offset = decodeOffset(args.cursor, scope)
  const limit = args.limit ?? DEFAULT_DRAFT_LIMIT

  const { account, result } = await call({ account: args.account, kind: "read" }, async (client) => {
    const own = await ownPublication(client, named)
    const reply = await client.get(draftsUrl(own, offset, limit))
    return { own, reply }
  })
  const { own } = result
  const page = readReply(result.reply, own)
  const drafts = page.items.map((item) => shapeDraft(item, own))
  // The reply's own `nextCursor` is ignored: it was null on the only page measured, so `hasMore` decides, and a bare list goes on while it is full.
  const more = page.hasMore ?? drafts.length >= limit
  return {
    method: "list",
    account,
    publication: publicationSummary(own),
    drafts,
    cursor: nextOffsetCursor(scope, offset, drafts.length, more),
    note: UNTRUSTED_NOTE,
  }
}
