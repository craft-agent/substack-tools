import { isRecord } from "../describe"
import { ToolError } from "../errors"
import { isPositiveInteger } from "../posts/shape"
import { failure } from "../substack/client-reply"
import { draftRevision, REVISION_LENGTH } from "./revision"

/** What a revision is written as: `REVISION_LENGTH` lowercase hex characters. */
const REVISION = new RegExp(`^[0-9a-f]{${REVISION_LENGTH}}$`)

/** The refusal of a revision that is not one: it is never echoed. */
function malformedRevision(): ToolError {
  return new ToolError(
    "invalid_argument",
    `\`revision\` must be the ${REVISION_LENGTH} lowercase hex characters \`substack_draft_read\` \`view\` gave for the draft.`,
  )
}

/** The error of a reply that is not the draft asked for: nothing of it is echoed. */
function notTheDraft(): ToolError {
  return failure("upstream_error", "unexpected_reply", "The draft did not come back as the draft asked for.")
}

/** The refusal of a draft that is not as it was when it was read, or whose revision is another draft's. */
function staleRevision(): ToolError {
  return new ToolError(
    "stale",
    "The draft is not as it was when it was read, or the revision is another draft's. Nothing was written. " +
      "Read it again with `substack_draft_read` `view`, and start from what it holds now.",
    { details: { reason: "revision" } },
  )
}

/** The revision a call names, in its right form; `invalid_argument` otherwise (never echoed). */
export function revisionOf(value: string): string {
  if (!REVISION.test(value)) throw malformedRevision()
  return value
}

/** The reply as the draft asked for; `upstream_error`/`unexpected_reply` otherwise. */
export function draftReplyOf(reply: unknown, id: number): Record<string, unknown> & { id: number } {
  if (!isRecord(reply) || !isPositiveInteger(reply.id) || reply.id !== id) throw notTheDraft()
  return { ...reply, id }
}

/** The draft's revision when it is the one the call names; `stale` otherwise. */
export function requireRevision(reply: Record<string, unknown>, revision: string): string {
  const current = draftRevision(reply)
  if (current !== revision) throw staleRevision()
  return current
}
