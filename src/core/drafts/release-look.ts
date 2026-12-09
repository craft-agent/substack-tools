import type { SubstackClient } from "../substack/client"
import type { OwnPublication } from "../substack/own-publication"
import { draftReplyOf } from "./draft-checks"
import { scheduledTimes } from "./revision"
import type { Draft } from "./schemas"
import { shapeDraft } from "./shape"

/** The hint of a look that found the draft published, shared by the tools that look at a release. */
export const PUBLISHED_HINT = "Hint only: the draft is published now."

/** The hint of a look that could not read the draft, shared by the tools that look at a release. */
export const UNREAD_HINT = "Hint only: the draft could not be read afterwards."

/** What a draft shows of its release when it is read after a write. */
export type ReleaseShown = {
  /** The draft as it is now. */
  draft: Draft
  /** Every release time Substack holds for it, as it gives them, sorted. */
  scheduled: string[]
  /** Whether it is published. */
  published: boolean
}

/**
 * One read of the draft after a write, for what it shows of its release. It never throws: it is null when the draft
 * cannot be read or the reply is not the draft.
 */
export async function readRelease(
  client: SubstackClient,
  own: OwnPublication,
  id: number,
): Promise<ReleaseShown | null> {
  try {
    const reply = draftReplyOf(await client.get(`${own.api}/drafts/${id}`), id)
    return {
      draft: shapeDraft(reply, own),
      scheduled: scheduledTimes(reply.postSchedules),
      published: reply.is_published === true,
    }
  } catch {
    return null
  }
}
