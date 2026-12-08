import { isRecord } from "../describe"
import { parseDocument, type DocNode } from "../document/node"
import { documentToMarkdown, joinBlocks } from "../document/to-markdown"
import { ToolError } from "../errors"
import { isPositiveInteger, MAX_LABEL } from "../posts/shape"
import type { SubstackCall } from "../substack/call"
import { failure } from "../substack/client-reply"
import { clipLine, UNTRUSTED_NOTE } from "../substack/clip"
import { namedPublication, ownPublication, publicationSummary } from "../substack/own-publication"
import { refuseForeignArguments, requireArgument } from "./arguments"
import { draftId } from "./draft-id"
import { MAX_KEPT_TYPES, type DraftReadInput, type ViewOutput } from "./schemas"
import { shapeDraft } from "./shape"

/** The most code points of Markdown a result keeps, counted as `clipCodePoints` counts: a body over it is cut at the end of a block. */
export const MAX_DRAFT_MARKDOWN = 40_000

/** What an empty body is read as. */
const EMPTY_DOCUMENT: DocNode = { type: "doc" }

/** The Markdown of a body as a result keeps it, and how many blocks were left out. */
type Cut = { markdown: string; omitted: number }

/** The number of code points in `text`. */
function codePoints(text: string): number {
  return Array.from(text).length
}

/** The error of a body that is no document: nothing of it is echoed. */
function unreadableBody(): ToolError {
  return new ToolError("upstream_error", "The draft's body is not a document this tool can read.", {
    details: { reason: "unexpected_document" },
  })
}

/**
 * The document of a draft's `draft_body`: an empty one for a body that is
 * absent, null or blank text, the parsed JSON of other text, and an object as
 * it is. Whether it is a document is for `parseDocument`.
 */
function bodyOf(raw: unknown): DocNode {
  if (raw === undefined || raw === null) return EMPTY_DOCUMENT
  if (typeof raw !== "string") return parseDocument(raw)
  if (raw.trim() === "") return EMPTY_DOCUMENT
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw unreadableBody()
  }
  return parseDocument(value)
}

/**
 * The leading `blocks` whose Markdown, joined as the whole body is and with its
 * final line break, fits `MAX_DRAFT_MARKDOWN`; `markdown` is the converter's
 * own when every block fits. A block is never cut.
 */
function cutBlocks(markdown: string, blocks: readonly string[]): Cut {
  if (codePoints(markdown) <= MAX_DRAFT_MARKDOWN) return { markdown, omitted: 0 }
  // A body only grows with each block, so the most blocks that fit are found by halving; the whole body does not fit.
  let fitting = 0
  let beyond = blocks.length
  while (beyond - fitting > 1) {
    const middle = Math.floor((fitting + beyond) / 2)
    if (codePoints(joinBlocks(blocks.slice(0, middle))) <= MAX_DRAFT_MARKDOWN) fitting = middle
    else beyond = middle
  }
  return { markdown: joinBlocks(blocks.slice(0, fitting)), omitted: blocks.length - fitting }
}

/** The types of the nodes carried in markers, each on one line and cut, at most `MAX_KEPT_TYPES`, and whether any was cut. */
export function keptTypes(kept: readonly DocNode[]): { types: string[]; cut: boolean } {
  const clipped = kept.slice(0, MAX_KEPT_TYPES).map((node) => clipLine(node.type, MAX_LABEL))
  return { types: clipped.map(({ text }) => text), cut: kept.length > MAX_KEPT_TYPES || clipped.some(({ cut }) => cut) }
}

/**
 * One draft of the account's publication with its body as Markdown. A bad
 * argument fails before any request. Finding the publication (the profile)
 * and reading the draft are one read of the account, which changes nothing.
 */
export async function readDraft(args: DraftReadInput, call: SubstackCall): Promise<ViewOutput> {
  refuseForeignArguments(args)
  const named = namedPublication(args.publication)
  const id = draftId(requireArgument(args, "draft"))

  const { account, result } = await call({ account: args.account, kind: "read" }, async (client) => {
    const own = await ownPublication(client, named)
    const reply = await client.get(`${own.api}/drafts/${id}`)
    return { own, reply }
  })
  const { own, reply } = result
  if (!isRecord(reply) || !isPositiveInteger(reply.id)) {
    throw failure("upstream_error", "unexpected_reply", "The draft did not come back as a draft.")
  }
  const converted = documentToMarkdown(bodyOf(reply.draft_body))
  const body = cutBlocks(converted.markdown, converted.blocks)
  const types = keptTypes(converted.kept)
  return {
    method: "view",
    account,
    publication: publicationSummary(own),
    info: shapeDraft(reply, own),
    markdown: body.markdown,
    omitted_blocks: body.omitted,
    kept: converted.kept.length,
    kept_types: types.types,
    clipped: [...(body.omitted > 0 ? ["markdown"] : []), ...(types.cut ? ["kept_types"] : [])],
    note: UNTRUSTED_NOTE,
  }
}
