import { isRecord } from "../describe"
import { ToolError } from "../errors"
import { failure } from "../substack/client-reply"
import { UNTRUSTED_NOTE, oneLine } from "../substack/clip"
import { decodeCursor, encodeCursor, type CursorScope } from "../substack/cursor"
import type { SubstackCall } from "../substack/call"
import { publicationHost } from "../substack/publications"
import { refuseForeignArguments, requireArgument } from "./arguments"
import { DEFAULT_ARCHIVE_LIMIT, type PostReadInput, type PostReadOutput } from "./schemas"
import { shapePost, type Post } from "./shape"

/** The most characters a `query` may hold once its whitespace is folded. */
const MAX_QUERY_LENGTH = 200

/** The read name a cursor of the archive carries. */
const ARCHIVE_READ = "archive"

/** The query of the call, on one line; `invalid_argument` when it holds no text or is too long, `null` when there is none. */
function queryOf(args: PostReadInput): string | null {
  if (args.query === undefined) return null
  const query = oneLine(args.query)
  if (query === "") throw new ToolError("invalid_argument", "`query` must hold text.")
  if (query.length > MAX_QUERY_LENGTH) {
    throw new ToolError("invalid_argument", `\`query\` is longer than ${MAX_QUERY_LENGTH} characters.`)
  }
  return query
}

/** The request for one page: newest first, the search when there is one, Substack's own cursor when continuing. Never an offset. */
function archiveUrl(host: string, query: string | null, limit: number, own: string | null): string {
  const url = new URL(`https://${host}/api/v1/archive`)
  url.searchParams.set("sort", "new")
  if (query !== null) url.searchParams.set("search", query)
  url.searchParams.set("limit", String(limit))
  if (own !== null) url.searchParams.set("cursor", own)
  return url.toString()
}

function unexpectedReply(host: string): ToolError {
  return failure("upstream_error", "unexpected_reply", `The archive of ${host} did not come back as a list of posts.`)
}

/** The posts and the next cursor of Substack's reply; `upstream_error` when it is not a list of posts with ids. */
function readReply(reply: unknown, host: string): { posts: Post[]; next: string | null } {
  if (!isRecord(reply) || !Array.isArray(reply.posts)) throw unexpectedReply(host)
  const { posts: items, nextCursor } = reply
  const posts = (items as unknown[]).map((item) => {
    if (!isRecord(item)) throw unexpectedReply(host)
    if (typeof item.id !== "number" || !Number.isInteger(item.id) || item.id <= 0) throw unexpectedReply(host)
    return shapePost(item)
  })
  return { posts, next: typeof nextCursor === "string" && nextCursor !== "" ? nextCursor : null }
}

/**
 * One page of a publication's archive, newest first or a search of it. A bad
 * argument or cursor fails before any request; the page is one read.
 */
export async function readArchive(args: PostReadInput, call: SubstackCall): Promise<PostReadOutput> {
  refuseForeignArguments(args)
  const host = publicationHost(requireArgument(args, "publication"))
  const query = queryOf(args)
  const scope: CursorScope = { read: ARCHIVE_READ, args: { publication: host, query } }
  const own = args.cursor === undefined ? null : decodeCursor(args.cursor, scope)
  const url = archiveUrl(host, query, args.limit ?? DEFAULT_ARCHIVE_LIMIT, own)

  const { account, result } = await call({ account: args.account, kind: "read" }, (client) => client.get(url))
  const { posts, next } = readReply(result, host)
  return {
    method: "archive",
    account,
    publication: host,
    query,
    posts,
    cursor: next !== null && posts.length > 0 ? encodeCursor(scope, next) : null,
    note: UNTRUSTED_NOTE,
  }
}
