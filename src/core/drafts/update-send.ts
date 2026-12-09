import { isRecord } from "../describe"
import { canonicalJson } from "../document/canonical"
import { isToolError, type ToolError } from "../errors"
import { imageScope } from "../images/scope"
import { stageImages } from "../images/stage"
import type { SubstackCall } from "../substack/call"
import type { SubstackClient } from "../substack/client"
import { failure } from "../substack/client-reply"
import {
  namedPublication,
  ownSubstackHost,
  publicationSummary,
  signedInPublication,
  type OwnPublication,
} from "../substack/own-publication"
import type { WriteEntry } from "../substack/outbox"
import { uncertainWrite } from "../substack/uncertain-write"
import type { ToolContext } from "../tool"
import { uploadImages } from "./image-upload"
import { canonicalBody, draftRevision, textOf } from "./revision"
import { shapeDraft } from "./shape"
import { planDraftChange, type DraftChange } from "./update-change"
import { planUpdate, type UpdatePlan } from "./update-plan"
import { DRAFT_UPDATE_ID, type DraftUpdateInput, type DraftUpdateOutput } from "./update-schemas"

/** The ledger's name for the request that changes the draft, which is the write itself. */
const UPDATE_STEP = "update_draft"

/** What the note of a result says of what the call did not do. */
const CHANGED_NOTE = "The draft was changed; nothing was published or emailed by this call."

/**
 * What one look at the draft after an `uncertain` write found: it is as it was (`unchanged`), it holds what was sent
 * (`applied`), it is neither (`differs`), or it could not be read (`failed`).
 */
type Look = "unchanged" | "applied" | "differs" | "failed"

/** What the look showed, as a hint: what was seen, never what happened. */
const LOOK_HINTS: Readonly<Record<Look, string>> = {
  unchanged: "Hint only: the draft is as it was before.",
  applied: "Hint only: the draft now holds what was sent.",
  differs: "Hint only: the draft differs from what it was and from what was sent.",
  failed: "Hint only: the draft could not be read afterwards.",
}

/** The note of a result: what the call did not do, and, for a scheduled draft, that its release goes out with the change. */
function noteOf(scheduledFor: string | null): string {
  return scheduledFor === null
    ? CHANGED_NOTE
    : `${CHANGED_NOTE} It is scheduled for ${scheduledFor}, and its release goes out with this change.`
}

/** Whether every field `plan` sent holds what was sent in `reply`. */
function holdsWhatWasSent(reply: Record<string, unknown>, plan: UpdatePlan, change: DraftChange): boolean {
  return (
    (plan.title === undefined || textOf(reply.draft_title) === plan.title) &&
    (plan.subtitle === undefined || textOf(reply.draft_subtitle) === plan.subtitle) &&
    (plan.audience === undefined || reply.audience === plan.audience) &&
    (change.document === undefined || canonicalBody(reply.draft_body) === canonicalJson(change.document))
  )
}

/**
 * One look at the draft after a write that may have gone through. It never throws: whatever goes wrong is `failed`.
 */
async function lookAtDraft(
  client: SubstackClient,
  own: OwnPublication,
  plan: UpdatePlan,
  change: DraftChange,
): Promise<Look> {
  try {
    const reply = await client.get(`${own.api}/drafts/${plan.id}`)
    if (!isRecord(reply) || reply.id !== plan.id) return "failed"
    if (draftRevision(reply) === plan.revision) return "unchanged"
    return holdsWhatWasSent(reply, plan, change) ? "applied" : "differs"
  } catch {
    return "failed"
  }
}

/** The error of a draft that may have been changed: what the client said, what the look showed, and what to do. */
function uncertainChange(error: ToolError, look: Look, id: number): ToolError {
  const advice =
    `The draft may have been changed. ${LOOK_HINTS[look]} ` +
    "Read it with `substack_draft_read` `view`, and do not change it again before a person has looked."
  return uncertainWrite(error, UPDATE_STEP, { look, draft: id }, advice)
}

/** The request body of `plan`: only what the call gives; an empty `draft_subtitle` clears the subtitle. */
function requestBody(plan: UpdatePlan, change: DraftChange): Record<string, string> {
  return {
    ...(plan.title !== undefined && { draft_title: plan.title }),
    ...(plan.subtitle !== undefined && { draft_subtitle: plan.subtitle }),
    ...(change.document !== undefined && { draft_body: JSON.stringify(change.document) }),
    ...(plan.audience !== undefined && { audience: plan.audience }),
  }
}

/**
 * Sends the change, once. A reply that is not the draft is `uncertain`, since Substack answered and the draft may have
 * changed. An `uncertain` failure of the request gets one look at the draft before it is thrown; any other failure
 * passes through as it is.
 */
async function sendChange(
  client: SubstackClient,
  entry: WriteEntry,
  own: OwnPublication,
  plan: UpdatePlan,
  change: DraftChange,
): Promise<Record<string, unknown> & { id: number }> {
  const body = requestBody(plan, change)
  try {
    return await entry.step(UPDATE_STEP, { decisive: true }, async () => {
      const reply = await client.send("PUT", `${own.api}/drafts/${plan.id}`, body)
      if (!isRecord(reply) || reply.id !== plan.id) {
        throw failure(
          "uncertain",
          "unexpected_reply",
          "Substack answered the request to change the draft with something that is not the draft.",
        )
      }
      return { ...reply, id: plan.id }
    })
  } catch (error) {
    if (!isToolError(error) || error.code !== "uncertain") throw error
    throw uncertainChange(error, await lookAtDraft(client, own, plan, change), plan.id)
  }
}

/**
 * Changes the draft as one write call: finds the account's publication, reads the draft and plans the change against
 * it (every refusal of that sends nothing and opens no ledger), then copies and uploads the local images and sends the
 * change once. The ledger of the write is removed when it ends known and kept when the step is `uncertain` or never
 * answered. Nothing is retried, and no message, error or ledger holds a title or a body. Local arguments are checked
 * again here and refuse before a request.
 */
export async function updateDraft(
  args: DraftUpdateInput,
  ctx: ToolContext,
  call: SubstackCall,
): Promise<DraftUpdateOutput> {
  const plan = planUpdate(args)
  const named = namedPublication(args.publication)
  const scope = imageScope(ctx)

  const { account, result } = await call({ account: args.account, kind: "write" }, async (client, outbox) => {
    const { own } = await signedInPublication(client, named)
    const change = planDraftChange(await client.get(`${own.api}/drafts/${plan.id}`), own, plan)
    const entry = await outbox.begin({ tool: DRAFT_UPDATE_ID, publication: ownSubstackHost(own), draft: plan.id })
    try {
      const staged = await stageImages(plan.paths, scope, entry.dir)
      await uploadImages(client, entry, own.api, staged, change.localImages)
      const reply = await sendChange(client, entry, own, plan, change)
      return { own, change, reply, images: staged.length }
    } finally {
      await entry.close()
    }
  })
  return {
    account,
    publication: publicationSummary(result.own),
    draft: shapeDraft(result.reply, result.own),
    images: result.images,
    note: noteOf(result.change.current.scheduled_for),
  }
}
