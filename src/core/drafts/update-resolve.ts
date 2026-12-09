import { imageScope } from "../images/scope"
import { summarizeImages, type ImageSummary } from "../images/summarize"
import type { SubstackCall } from "../substack/call"
import { sharedWhileRunning } from "../substack/in-flight"
import {
  namedPublication,
  ownSubstackHost,
  signedInPublication,
  type OwnPublication,
} from "../substack/own-publication"
import { ANY_TARGET } from "../targets"
import type { ToolContext } from "../tool"
import { planDraftChange, type DraftChange } from "./update-change"
import { planUpdate, type UpdatePlan } from "./update-plan"
import type { DraftUpdateInput } from "./update-schemas"

/**
 * What the prompt of a call to change a draft is drawn from: the plan of its arguments, where the draft is, the draft's
 * change as it stands now, and the images the new body would carry.
 */
export type UpdateResolution = {
  /** The label of the account the call resolved to. */
  account: string
  own: OwnPublication
  /** The signed-in user's id. */
  userId: number
  plan: UpdatePlan
  change: DraftChange
  /** The local images the Markdown names, checked and hashed where they are. */
  images: ImageSummary[]
}

/** The resolutions being made, shared while they run (see `sharedWhileRunning`): each is one paced read of the account. */
const shared = sharedWhileRunning<UpdateResolution>()

/** The profile read, the draft read and the images of a call, with nothing shared. */
async function resolveNow(args: DraftUpdateInput, ctx: ToolContext, call: SubstackCall): Promise<UpdateResolution> {
  const plan = planUpdate(args)
  const named = namedPublication(args.publication)
  const images = await summarizeImages(plan.paths, imageScope(ctx))
  const { account, result } = await call({ account: args.account, kind: "read" }, async (client) => {
    const { own, userId } = await signedInPublication(client, named)
    return { own, userId, reply: await client.get(`${own.api}/drafts/${plan.id}`) }
  })
  const { own, userId, reply } = result
  return { account, own, userId, plan, change: planDraftChange(reply, own, plan), images }
}

/**
 * Resolves a call for its prompt: one paced read of the account and the draft, shared with every resolution of the
 * same call that overlaps it. It rejects with what the draft's plan refuses.
 */
export function resolveUpdate(args: DraftUpdateInput, ctx: ToolContext, call: SubstackCall): Promise<UpdateResolution> {
  return shared(args, ctx, () => resolveNow(args, ctx, call))
}

/**
 * What the call writes to: `*` for a new body, which no stored answer may cover, and for a scheduled draft, whose
 * release goes out with the change; else the account's publication, as `<account>/<subdomain>.substack.com`. Only
 * the second needs the draft.
 */
export async function updateTargets(args: DraftUpdateInput, ctx: ToolContext, call: SubstackCall): Promise<string[]> {
  if (planUpdate(args).markdown !== undefined) return [ANY_TARGET]
  const { account, own, change } = await resolveUpdate(args, ctx, call)
  if (change.current.scheduled_for !== null) return [ANY_TARGET]
  return [`${account}/${ownSubstackHost(own)}`]
}
