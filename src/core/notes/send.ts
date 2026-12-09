import { isRecord } from "../describe"
import { isToolError, type ToolError } from "../errors"
import { isPositiveInteger } from "../posts/shape"
import type { SubstackCall } from "../substack/call"
import type { SubstackClient } from "../substack/client"
import { failure } from "../substack/client-reply"
import type { WriteEntry } from "../substack/outbox"
import { userIdOf } from "../substack/own-publication"
import { uncertainWrite } from "../substack/uncertain-write"
import { confirmWrite, type ToolContext, type ToolSpec } from "../tool"
import { handleOf, noteUrl } from "./address"
import { confirmMessage } from "./facts"
import { planNote, type NotePlan } from "./plan"
import { resolveNote } from "./resolve"
import { NOTE_CREATE_ID, type NoteCreateInput, type NoteCreateOutput } from "./schemas"

/** The ledger's name for the request that posts the Note, which is the write itself. */
const POST_STEP = "post_note"

/** The request that posts a Note, as the web app sends it: the trailing slash is part of the address. */
const NOTE_FEED_URL = "https://substack.com/api/v1/comment/feed/"

/** The note of a result: the Note is public, and nothing here reaches it again. */
const POSTED_NOTE = "The Note is public now. These tools cannot read, change or delete it."

/** What the error of a Note that may have been posted tells a person to do: no tool here can look at a Note. */
const UNCERTAIN_ADVICE =
  "The Note may have been posted. These tools cannot read Notes, so look at the account's profile on Substack to see whether it is there, " +
  "and do not post it again before a person has looked."

/** Whether `value` can be the id of a Note: a positive whole number a result can carry exactly. */
function isNoteId(value: unknown): value is number {
  return isPositiveInteger(value) && Number.isSafeInteger(value)
}

/** The error of a Note that may have been posted: what the client said, and what to do. There is no look afterwards to add. */
function uncertainNote(error: ToolError): ToolError {
  return uncertainWrite(error, POST_STEP, {}, UNCERTAIN_ADVICE)
}

/**
 * Sends the request that posts, once, and gives the Note's id. A reply that is not an object with a positive whole
 * `id` (a safe integer) is `uncertain`, since Substack answered and the Note may have been posted. An `uncertain`
 * failure is thrown as `uncertainNote` says; any other failure passes through as it is.
 */
async function sendNote(client: SubstackClient, entry: WriteEntry, plan: NotePlan): Promise<number> {
  try {
    return await entry.step(POST_STEP, { decisive: true }, async () => {
      const reply = await client.send("POST", NOTE_FEED_URL, {
        bodyJson: plan.document,
        tabId: "for-you",
        surface: "feed",
        replyMinimumRole: "everyone",
      })
      if (!isRecord(reply) || !isNoteId(reply.id)) {
        throw failure(
          "uncertain",
          "unexpected_reply",
          "Substack answered the request to post the Note with something that is not a Note.",
        )
      }
      return reply.id
    })
  } catch (error) {
    if (!isToolError(error) || error.code !== "uncertain") throw error
    throw uncertainNote(error)
  }
}

/**
 * Posts the Note as one write call: reads the profile (who is signed in, and the handle the Note's address is made
 * from), opens the ledger, then posts once. The ledger of the write is removed when it ends known and kept when the
 * step is `uncertain` or never answered. Nothing is retried, and no message, error or ledger holds the text. Local
 * arguments are checked again here and refuse before a request.
 */
export async function postNote(args: NoteCreateInput, ctx: ToolContext, call: SubstackCall): Promise<NoteCreateOutput> {
  const plan = planNote(args)

  const { account, result } = await call({ account: args.account, kind: "write" }, async (client, outbox) => {
    const profile = await client.profile()
    userIdOf(profile)
    const entry = await outbox.begin({ tool: NOTE_CREATE_ID })
    try {
      return { handle: handleOf(profile), id: await sendNote(client, entry, plan) }
    } finally {
      await entry.close()
    }
  })
  return { account, posted: { id: result.id, url: noteUrl(result.handle, result.id) }, note: POSTED_NOTE }
}

/**
 * Posts the Note after the person's own form, when the entry point gives one: the form is answered outside the write
 * call, never under the label's lock, and a call that is refused or declined sends nothing. Without a form the
 * harness's approval stands.
 */
export async function postNoteWithConsent(
  spec: Pick<ToolSpec, "id" | "class">,
  args: NoteCreateInput,
  ctx: ToolContext,
  call: SubstackCall,
): Promise<NoteCreateOutput> {
  if (ctx.confirm) await confirmWrite(spec, ctx, confirmMessage(await resolveNote(args, ctx, call)))
  return postNote(args, ctx, call)
}
