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
import { planCreate } from "./create-plan"
import type { DraftCreateInput } from "./write-schemas"

/**
 * What the prompt of a call to create a draft is drawn from: where the draft would go, and the images it would
 * carry.
 */
export type CreateResolution = {
  /** The label of the account the call resolved to. */
  account: string
  own: OwnPublication
  /** The signed-in user's id. */
  userId: number
  /** The local images the Markdown names, checked and hashed where they are. */
  images: ImageSummary[]
}

/** The resolutions being made, shared while they run (see `sharedWhileRunning`): each needs the publication, one paced read. */
const shared = sharedWhileRunning<CreateResolution>()

/** The profile read and the images of a call, with nothing shared. */
async function resolveNow(args: DraftCreateInput, ctx: ToolContext, call: SubstackCall): Promise<CreateResolution> {
  const { paths } = planCreate(args)
  const named = namedPublication(args.publication)
  const images = await summarizeImages(paths, imageScope(ctx))
  const { account, result } = await call({ account: args.account, kind: "read" }, (client) =>
    signedInPublication(client, named),
  )
  return { account, ...result, images }
}

/**
 * Resolves a call for its prompt: one paced read of the account, shared with every resolution of the same call that
 * overlaps it.
 */
export function resolveCreate(args: DraftCreateInput, ctx: ToolContext, call: SubstackCall): Promise<CreateResolution> {
  return shared(args, ctx, () => resolveNow(args, ctx, call))
}

/**
 * What the call writes to: `*` when the Markdown names a local image, since an answer stored for a publication must
 * never cover a write that takes a file off the machine; else the account's publication, as
 * `<account>/<subdomain>.substack.com`.
 */
export async function createTargets(args: DraftCreateInput, ctx: ToolContext, call: SubstackCall): Promise<string[]> {
  if (planCreate(args).paths.length > 0) return [ANY_TARGET]
  const { account, own } = await resolveCreate(args, ctx, call)
  return [`${account}/${ownSubstackHost(own)}`]
}
