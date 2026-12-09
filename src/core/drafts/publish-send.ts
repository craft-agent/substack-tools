import { isRecord } from "../describe"
import { isToolError, ToolError } from "../errors"
import type { SubstackCall } from "../substack/call"
import type { SubstackClient } from "../substack/client"
import { failure } from "../substack/client-reply"
import type { WriteEntry } from "../substack/outbox"
import {
  namedPublication,
  ownSubstackHost,
  publicationSummary,
  signedInPublication,
  type OwnPublication,
} from "../substack/own-publication"
import { uncertainWrite } from "../substack/uncertain-write"
import { confirmWrite, type ToolContext, type ToolSpec } from "../tool"
import { checksOf, unexpectedChecks } from "./prepublish"
import { confirmMessage } from "./publish-facts"
import { noteOf, postOf } from "./publish-post"
import { planPublish, publishable, type PublishPlan } from "./publish-plan"
import { resolvePublish } from "./publish-resolve"
import { DRAFT_PUBLISH_ID, type DraftPublishInput, type DraftPublishOutput } from "./publish-schemas"

/** The ledger's name for the request that publishes the draft, which is the write itself. */
const PUBLISH_STEP = "publish"

/** The most errors of Substack's own check a refusal names. */
const MAX_NAMED_ERRORS = 10

/**
 * What one look at the draft after an `uncertain` publish found: it is published (`published`), it is not
 * (`unpublished`), or it could not be read (`failed`).
 */
type Look = "published" | "unpublished" | "failed"

/** What the look showed, as a hint: what was seen, never what happened. */
const LOOK_HINTS: Readonly<Record<Look, string>> = {
  published: "Hint only: the draft is published now.",
  unpublished: "Hint only: the draft is not published.",
  failed: "Hint only: the draft could not be read afterwards.",
}

/** The refusal of a draft Substack's own check names errors for: their identifiers, and what to do. */
function checkedErrors(identifiers: (string | null)[]): ToolError {
  return new ToolError(
    "invalid_argument",
    "Substack's own check of the draft names errors, so it is not published. " +
      "Read them with `substack_draft_read` `prepublish`, have them fixed, and call again with the draft's new `revision`.",
    { details: { reason: "prepublish", errors: identifiers.slice(0, MAX_NAMED_ERRORS) } },
  )
}

/** Refuses a draft whose checks, as `reply` gives them, name an error; `upstream_error` for checks that are not an object. */
function requireNoCheckErrors(reply: unknown): void {
  if (!isRecord(reply)) throw unexpectedChecks()
  const { checks } = checksOf(reply.errors)
  if (checks.length > 0) throw checkedErrors(checks.map(({ identifier }) => identifier))
}

/** One look at the draft after a publish that may have gone through. It never throws: whatever goes wrong is `failed`. */
async function lookAtDraft(client: SubstackClient, own: OwnPublication, id: number): Promise<Look> {
  try {
    const reply = await client.get(`${own.api}/drafts/${id}`)
    if (!isRecord(reply) || reply.id !== id) return "failed"
    return reply.is_published === true ? "published" : "unpublished"
  } catch {
    return "failed"
  }
}

/** The error of a draft that may have been published: what the client said, what the look showed, and what to do. */
function uncertainPublish(error: ToolError, look: Look, plan: PublishPlan): ToolError {
  const advice =
    `The draft may have been published${plan.sendEmail ? " and emailed to subscribers" : ""}. ${LOOK_HINTS[look]} ` +
    "Check with `substack_publication_read` `published` whether the post is out, and do not publish the draft again before a person has looked."
  return uncertainWrite(error, PUBLISH_STEP, { look, draft: plan.id }, advice)
}

/**
 * Sends the request that publishes, once. A reply that is not an object is `uncertain`, since Substack answered and
 * the draft may have been published. An `uncertain` failure of the request gets one look at the draft before it is
 * thrown; any other failure passes through as it is.
 */
async function sendPublish(
  client: SubstackClient,
  entry: WriteEntry,
  own: OwnPublication,
  plan: PublishPlan,
): Promise<Record<string, unknown>> {
  try {
    return await entry.step(PUBLISH_STEP, { decisive: true }, async () => {
      const reply = await client.send("POST", `${own.api}/drafts/${plan.id}/publish`, {
        send: plan.sendEmail,
        share_automatically: false,
      })
      if (!isRecord(reply)) {
        throw failure(
          "uncertain",
          "unexpected_reply",
          "Substack answered the request to publish the draft with something that is not an object.",
        )
      }
      return reply
    })
  } catch (error) {
    if (!isToolError(error) || error.code !== "uncertain") throw error
    throw uncertainPublish(error, await lookAtDraft(client, own, plan.id), plan)
  }
}

/**
 * Publishes the draft as one write call: finds the account's publication, reads the draft and Substack's own checks
 * of it (every refusal of that sends nothing and opens no ledger), then publishes once. The ledger of the write is
 * removed when it ends known and kept when the step is `uncertain` or never answered. Nothing is retried, and no
 * message, error or ledger holds a title or a body. Local arguments are checked again here and refuse before a
 * request.
 */
export async function publishDraft(
  args: DraftPublishInput,
  ctx: ToolContext,
  call: SubstackCall,
): Promise<DraftPublishOutput> {
  const plan = planPublish(args)
  const named = namedPublication(args.publication)

  const { account, result } = await call({ account: args.account, kind: "write" }, async (client, outbox) => {
    const { own } = await signedInPublication(client, named)
    publishable(await client.get(`${own.api}/drafts/${plan.id}`), own, plan)
    requireNoCheckErrors(await client.get(`${own.api}/drafts/${plan.id}/prepublish`))
    const entry = await outbox.begin({ tool: DRAFT_PUBLISH_ID, publication: ownSubstackHost(own), draft: plan.id })
    try {
      return { own, reply: await sendPublish(client, entry, own, plan) }
    } finally {
      await entry.close()
    }
  })
  return {
    account,
    publication: publicationSummary(result.own),
    post: postOf(result.reply, result.own, plan.id),
    email_requested: plan.sendEmail,
    note: noteOf(plan.sendEmail),
  }
}

/**
 * Publishes the draft after the person's own form, when the entry point gives one: the form is answered outside the
 * write call, never under the label's lock, and a call that is refused or declined sends nothing. Without a form the
 * harness's approval stands.
 */
export async function publishWithConsent(
  spec: Pick<ToolSpec, "id" | "class">,
  args: DraftPublishInput,
  ctx: ToolContext,
  call: SubstackCall,
): Promise<DraftPublishOutput> {
  if (ctx.confirm) await confirmWrite(spec, ctx, confirmMessage(await resolvePublish(args, ctx, call)))
  return publishDraft(args, ctx, call)
}
