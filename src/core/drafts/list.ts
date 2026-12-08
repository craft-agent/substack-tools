import { isRecord } from "../describe"
import type { ToolError } from "../errors"
import { isoDate, isPositiveInteger, MAX_LABEL, MAX_TITLE } from "../posts/shape"
import type { SubstackCall } from "../substack/call"
import { failure } from "../substack/client-reply"
import { clipLine, UNTRUSTED_NOTE } from "../substack/clip"
import type { CursorScope } from "../substack/cursor"
import { decodeOffset, nextOffsetCursor } from "../substack/offset"
import { namedPublication, ownPublication, publicationSummary, type OwnPublication } from "../substack/own-publication"
import { refuseForeignArguments } from "./arguments"
import { DEFAULT_DRAFT_LIMIT, type Draft, type DraftReadInput, type ListOutput } from "./schemas"

/** The read name a cursor of `list` carries. */
const DRAFTS_READ = "drafts"

/** The order `clipped` lists the fields in. */
const CLIPPED_ORDER = ["title", "subtitle", "audience", "type"]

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

/** The first of `values` that is text with something in it, else undefined. */
function firstFilled(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === "string" && clipLine(value, 1).text !== "")
}

/** When Substack will release the draft: the `trigger_at` of the first schedule that holds a date, else null. */
function scheduledFor(schedules: unknown): string | null {
  if (!Array.isArray(schedules)) return null
  for (const schedule of schedules as unknown[]) {
    const date = isRecord(schedule) ? isoDate(schedule.trigger_at) : null
    if (date !== null) return date
  }
  return null
}

/** A draft as Substack lists it (`raw` holds its `id`), with every text on one line and cut; whatever Substack leaves out, or gives as another type, is null. */
function shapeDraft(raw: Record<string, unknown>, own: OwnPublication): Draft {
  const clipped: string[] = []
  const clip = (name: string, value: string | undefined, max: number): string | null => {
    if (value === undefined) return null
    const result = clipLine(value, max)
    if (result.cut) clipped.push(name)
    return result.text
  }
  const id = raw.id as number
  return {
    id,
    title: clip("title", firstFilled(raw.draft_title, raw.title), MAX_TITLE),
    subtitle: clip("subtitle", firstFilled(raw.draft_subtitle, raw.subtitle), MAX_TITLE),
    audience: clip("audience", firstFilled(raw.audience), MAX_LABEL),
    type: clip("type", firstFilled(raw.type), MAX_LABEL),
    created: isoDate(raw.draft_created_at),
    updated: isoDate(raw.draft_updated_at),
    scheduled_for: scheduledFor(raw.postSchedules),
    emails_on_release: typeof raw.should_send_email === "boolean" ? raw.should_send_email : null,
    edit_url: `${new URL(own.api).origin}/publish/post/${id}`,
    clipped: CLIPPED_ORDER.filter((name) => clipped.includes(name)),
  }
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
