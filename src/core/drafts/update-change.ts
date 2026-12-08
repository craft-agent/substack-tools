import { isRecord } from "../describe"
import { markdownToDocument, type LocalImage } from "../document/from-markdown"
import type { DocNode } from "../document/node"
import { documentToMarkdown } from "../document/to-markdown"
import { ToolError } from "../errors"
import { isPositiveInteger } from "../posts/shape"
import { failure } from "../substack/client-reply"
import type { OwnPublication } from "../substack/own-publication"
import { bodyPlanOf } from "./body-plan"
import { bodyOf } from "./draft-body"
import { keptChange, keptNodesRefusal } from "./kept-guard"
import { draftRevision } from "./revision"
import type { Draft } from "./schemas"
import { shapeDraft } from "./shape"
import type { UpdatePlan } from "./update-plan"

/** What a change to a draft is, worked out from the draft as it is: everything the prompt shows and the write sends. */
export type DraftChange = {
  /** The draft's revision as the reply it was planned from gives it, which is the one the call named. */
  revision: string
  /** The draft as it is now. */
  current: Draft
  /** The new body, when the call gives one, built like the old one. */
  document?: DocNode
  /** The local images of the new body, whose nodes are in `document`. */
  localImages: LocalImage[]
  /** The nodes the old body carries whole that the new one lacks; only a call that lets them go gets here with any. */
  dropped: DocNode[]
  /** The nodes the new body carries whole that the old one lacked; only a call that lets them go gets here with any. */
  added: DocNode[]
}

/** The error of a reply that is not the draft asked for: nothing of it is echoed. */
function notTheDraft(): ToolError {
  return failure("upstream_error", "unexpected_reply", "The draft did not come back as the draft asked for.")
}

/** The refusal of a draft that is published: these tools change drafts only. */
function publishedDraft(): ToolError {
  return new ToolError(
    "invalid_argument",
    "The draft is published, and a published post is not changed by these tools; a person edits it on Substack.",
    { details: { reason: "published" } },
  )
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

/** The new body of `plan` over the old one `reply` holds, with what it does to the nodes carried whole. */
function changedBody(reply: Record<string, unknown>, plan: UpdatePlan, markdown: string) {
  const old = bodyOf(reply.draft_body)
  const { document, kept, localImages } = bodyPlanOf(markdownToDocument(markdown, { like: old }))
  const change = keptChange(documentToMarkdown(old).kept, kept)
  if ((change.dropped.length > 0 || change.added.length > 0) && !plan.replaceUnsupported) {
    throw keptNodesRefusal(change)
  }
  return { document, localImages, ...change }
}

/**
 * The change `plan` makes to the draft `reply` is, or the refusal of it: `upstream_error` for a reply that is not
 * the draft asked for; `invalid_argument` for a draft that is published and for a new body that loses, alters or adds
 * nodes carried whole when the call did not say to let them go (`details.reason` `kept_nodes_changed`); `stale` when
 * the draft's revision is not the one the call names. Nothing is sent and no file is read.
 */
export function planDraftChange(reply: unknown, own: OwnPublication, plan: UpdatePlan): DraftChange {
  if (!isRecord(reply) || !isPositiveInteger(reply.id) || reply.id !== plan.id) throw notTheDraft()
  if (reply.is_published === true) throw publishedDraft()
  const revision = draftRevision(reply)
  if (revision !== plan.revision) throw staleRevision()
  const current = shapeDraft(reply, own)
  if (plan.markdown === undefined) return { revision, current, localImages: [], dropped: [], added: [] }
  return { revision, current, ...changedBody(reply, plan, plan.markdown) }
}
