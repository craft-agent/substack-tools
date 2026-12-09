import type { SubstackCall } from "../substack/call"
import { sharedWhileRunning } from "../substack/in-flight"
import type { UnsettledWrite } from "../substack/outbox-read"
import { userIdOf } from "../substack/own-publication"
import { unsettledBy } from "../substack/unsettled"
import type { ToolContext } from "../tool"
import { handleOf } from "./address"
import { planNote, type NotePlan } from "./plan"
import { NOTE_CREATE_ID, type NoteCreateInput } from "./schemas"

/**
 * What the prompt of a call to post a Note is drawn from: the plan of its arguments, who is signed in, and the
 * earlier Notes whose outcome is unknown. A Note needs no publication, so none is looked for.
 */
export type NoteResolution = {
  /** The label of the account the call resolved to. */
  account: string
  /** The signed-in user's id. */
  userId: number
  /** The signed-in user's handle when it is a plain one; else null. */
  handle: string | null
  plan: NotePlan
  /** The earlier calls of this tool whose outcome is unknown, newest first. */
  unsettled: UnsettledWrite[]
}

/** The resolutions being made, shared while they run (see `sharedWhileRunning`): each is one paced read of the account. */
const shared = sharedWhileRunning<NoteResolution>()

/** The profile read and the ledger's look, with nothing shared. */
async function resolveNow(args: NoteCreateInput, call: SubstackCall): Promise<NoteResolution> {
  const plan = planNote(args)
  const { account, result } = await call({ account: args.account, kind: "read" }, async (client, outbox) => {
    const profile = await client.profile()
    const unsettled = unsettledBy(await outbox.unsettled(), NOTE_CREATE_ID)
    return { userId: userIdOf(profile), handle: handleOf(profile), unsettled }
  })
  return { account, ...result, plan }
}

/**
 * Resolves a call for its prompt: one paced read of the account's profile and the ledger, shared with every
 * resolution of the same call that overlaps it. It rejects with what `planNote` refuses.
 */
export function resolveNote(args: NoteCreateInput, ctx: ToolContext, call: SubstackCall): Promise<NoteResolution> {
  return shared(args, ctx, () => resolveNow(args, call))
}
