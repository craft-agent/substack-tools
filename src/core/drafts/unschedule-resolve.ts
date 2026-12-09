import type { SubstackCall } from "../substack/call"
import { sharedWhileRunning } from "../substack/in-flight"
import type { UnsettledWrite } from "../substack/outbox-read"
import {
  namedPublication,
  ownSubstackHost,
  signedInPublication,
  type OwnPublication,
} from "../substack/own-publication"
import { unsettledBy } from "../substack/unsettled"
import type { ToolContext } from "../tool"
import type { ReleaseState } from "./release-state"
import { cancellable, planUnschedule, type UnschedulePlan } from "./unschedule-plan"
import { DRAFT_UNSCHEDULE_ID, type DraftUnscheduleInput } from "./unschedule-schemas"

/**
 * What the prompt of a call to cancel a release is drawn from: the plan of its arguments, where the draft is, the
 * draft as it stands now with its release times, and the earlier calls on the draft whose outcome is unknown.
 */
export type UnscheduleResolution = {
  /** The label of the account the call resolved to. */
  account: string
  own: OwnPublication
  /** The signed-in user's id. */
  userId: number
  plan: UnschedulePlan
  state: ReleaseState
  /** The earlier calls of this tool on this draft whose outcome is unknown, newest first. */
  unsettled: UnsettledWrite[]
}

/** The resolutions being made, shared while they run (see `sharedWhileRunning`): each is one paced read of the account. */
const shared = sharedWhileRunning<UnscheduleResolution>()

/** The profile read, the draft read and the ledger's look, with nothing shared. */
async function resolveNow(args: DraftUnscheduleInput, call: SubstackCall): Promise<UnscheduleResolution> {
  const plan = planUnschedule(args)
  const named = namedPublication(args.publication)
  const { account, result } = await call({ account: args.account, kind: "read" }, async (client, outbox) => {
    const { own, userId } = await signedInPublication(client, named)
    const state = cancellable(await client.get(`${own.api}/drafts/${plan.id}`), own, plan)
    const unsettled = unsettledBy(await outbox.unsettled(), DRAFT_UNSCHEDULE_ID, plan.id)
    return { own, userId, state, unsettled }
  })
  const { own, userId, state, unsettled } = result
  return { account, own, userId, plan, state, unsettled }
}

/**
 * Resolves a call for its prompt: one paced read of the account, the draft and the ledger, shared with every
 * resolution of the same call that overlaps it. It rejects with what `cancellable` refuses.
 */
export function resolveUnschedule(
  args: DraftUnscheduleInput,
  ctx: ToolContext,
  call: SubstackCall,
): Promise<UnscheduleResolution> {
  return shared(args, ctx, () => resolveNow(args, call))
}

/**
 * What the call writes to: the account's publication, as `<account>/<subdomain>.substack.com`, so an answer may be
 * saved for cancelling releases there. It needs the draft read, and rejects with what `cancellable` refuses.
 */
export async function unscheduleTargets(
  args: DraftUnscheduleInput,
  ctx: ToolContext,
  call: SubstackCall,
): Promise<string[]> {
  const { account, own } = await resolveUnschedule(args, ctx, call)
  return [`${account}/${ownSubstackHost(own)}`]
}
