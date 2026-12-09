import type { SubstackCall } from "../substack/call"
import { sharedWhileRunning } from "../substack/in-flight"
import type { UnsettledWrite } from "../substack/outbox-read"
import { namedPublication, signedInPublication, type OwnPublication } from "../substack/own-publication"
import { unsettledBy } from "../substack/unsettled"
import type { ToolContext } from "../tool"
import { emailSubscribers } from "./email-count"
import { planPublish, publishable, type PublishPlan } from "./publish-plan"
import { DRAFT_PUBLISH_ID, type DraftPublishInput } from "./publish-schemas"
import type { ReleaseState } from "./release-state"

/**
 * What the prompt of a call to publish a draft is drawn from: the plan of its arguments, where the draft is, the
 * draft as it stands now, how many email subscribers the post would reach, and the earlier calls on the draft whose
 * outcome is unknown.
 */
export type PublishResolution = {
  /** The label of the account the call resolved to. */
  account: string
  own: OwnPublication
  /** The signed-in user's id. */
  userId: number
  plan: PublishPlan
  state: ReleaseState
  /** The publication's email subscribers; null when the call emails nobody or the number could not be read. */
  emailSubscribers: number | null
  /** The earlier calls of this tool on this draft whose outcome is unknown, newest first. */
  unsettled: UnsettledWrite[]
}

/** The resolutions being made, shared while they run (see `sharedWhileRunning`): each is one paced read of the account. */
const shared = sharedWhileRunning<PublishResolution>()

/** The profile read, the draft read, the summary (only for a call that emails) and the ledger's look, with nothing shared. */
async function resolveNow(args: DraftPublishInput, call: SubstackCall): Promise<PublishResolution> {
  const plan = planPublish(args)
  const named = namedPublication(args.publication)
  const { account, result } = await call({ account: args.account, kind: "read" }, async (client, outbox) => {
    const { own, userId } = await signedInPublication(client, named)
    const state = publishable(await client.get(`${own.api}/drafts/${plan.id}`), own, plan)
    const subscribers = plan.sendEmail ? await emailSubscribers(client, own) : null
    const unsettled = unsettledBy(await outbox.unsettled(), DRAFT_PUBLISH_ID, plan.id)
    return { own, userId, state, subscribers, unsettled }
  })
  const { own, userId, state, subscribers, unsettled } = result
  return { account, own, userId, plan, state, emailSubscribers: subscribers, unsettled }
}

/**
 * Resolves a call for its prompt: one paced read of the account, the draft and the ledger, shared with every
 * resolution of the same call that overlaps it. It rejects with what `publishable` refuses.
 */
export function resolvePublish(
  args: DraftPublishInput,
  ctx: ToolContext,
  call: SubstackCall,
): Promise<PublishResolution> {
  return shared(args, ctx, () => resolveNow(args, call))
}
