import { isRecord } from "../describe"
import { ToolError } from "../errors"
import type { OwnPublication } from "../substack/own-publication"
import { draftReplyOf, requireRevision } from "./draft-checks"
import { scheduledTimes, textOf } from "./revision"
import type { Draft } from "./schemas"
import { shapeDraft } from "./shape"

/** The kind of node whose `text` is the words of a body. */
const TEXT_NODE = "text"

/** What the words of a text are split at. */
const WORD_BREAK = /\s+/

/** What a draft is, as far as a release of it needs to know: what it is now, when it is scheduled and what it holds. */
export type ReleaseState = {
  /** The draft's revision, which is the one the call named. */
  revision: string
  /** The draft as it is now. */
  current: Draft
  /** Every release time Substack holds for the draft, as it gives them, sorted; none when it is not scheduled. */
  scheduled: string[]
  /** Whether the draft has a title that is not blank (`draft_title`). */
  titled: boolean
  /** How many words the text of its body holds. */
  words: number
}

/** The refusal of a draft that is published: there is nothing to release or cancel. */
function publishedDraft(): ToolError {
  return new ToolError(
    "invalid_argument",
    "The draft is published already; there is nothing left to release or cancel.",
    { details: { reason: "published" } },
  )
}

/** The refusal of a release of a draft with no title. */
function untitledDraft(): ToolError {
  return new ToolError(
    "invalid_argument",
    "The draft has no title, so it is not released. Give it one with `substack_draft_update`, read it again with `substack_draft_read` `view` for its new `revision`, and call again.",
    { details: { reason: "no_title" } },
  )
}

/** The refusal of a release of a draft with no text. */
function textlessDraft(): ToolError {
  return new ToolError(
    "invalid_argument",
    "The draft has no text, so it is not released. Write its body with `substack_draft_update`, read it again with `substack_draft_read` `view` for its new `revision`, and call again.",
    { details: { reason: "no_text" } },
  )
}

/** The body of a draft as a value: parsed when it is text, as it is otherwise; undefined when it is text that is no JSON. */
function bodyValue(raw: unknown): unknown {
  if (typeof raw !== "string") return raw
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

/**
 * How many words the text nodes of `raw` hold, `raw` being a draft's body as text or as an object: a node of type
 * `text` whose `text` is text, reached through `content` lists, counts the parts of its text between white space.
 * Whatever is not that is skipped, so it never throws and a body that cannot be read holds none.
 */
function wordsOf(raw: unknown): number {
  const stack: unknown[] = [bodyValue(raw)]
  let words = 0
  while (stack.length > 0) {
    const node = stack.pop()
    if (!isRecord(node)) continue
    if (node.type === TEXT_NODE && typeof node.text === "string") {
      words += node.text.split(WORD_BREAK).filter((part) => part !== "").length
    }
    if (Array.isArray(node.content)) stack.push(...(node.content as unknown[]))
  }
  return words
}

/**
 * The state of the draft `reply` is, for a release of `plan`'s draft: `upstream_error` for a reply that is not the
 * draft, `invalid_argument` (`details.reason` `published`) for a published one, `stale` for another revision; in that
 * order. Nothing is sent.
 */
export function releaseState(
  reply: unknown,
  own: OwnPublication,
  plan: { id: number; revision: string },
): ReleaseState {
  const draft = draftReplyOf(reply, plan.id)
  if (draft.is_published === true) throw publishedDraft()
  const revision = requireRevision(draft, plan.revision)
  return {
    revision,
    current: shapeDraft(draft, own),
    scheduled: scheduledTimes(draft.postSchedules),
    titled: textOf(draft.draft_title).trim() !== "",
    words: wordsOf(draft.draft_body),
  }
}

/** Refuses a release of a draft with no title (`details.reason` `no_title`) or no text (`no_text`), in that order. */
export function requireReleasable(state: ReleaseState): void {
  if (!state.titled) throw untitledDraft()
  if (state.words === 0) throw textlessDraft()
}
