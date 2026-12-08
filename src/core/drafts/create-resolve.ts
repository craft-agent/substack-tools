import { canonicalJson } from "../document/canonical"
import { imageScope } from "../images/scope"
import { summarizeImages, type ImageSummary } from "../images/summarize"
import type { SubstackCall } from "../substack/call"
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

/**
 * The resolutions being made, by the call they are for: the canonical JSON of its arguments and its working directory.
 * An entry point resolves the targets and the description of one call at the same time, each with its own copy of the
 * arguments, and each needs the publication, which costs one paced read of the account. A resolution that is still
 * running is shared, so the two make one read; it is removed as soon as it settles, whether it succeeds or fails, so a
 * later resolution of the same call (the entry point's check right before the run) reads again and sees what is true
 * then. The first caller's call and signal serve every caller that joins it.
 */
const inFlight = new Map<string, Promise<CreateResolution>>()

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
  const key = canonicalJson({ args, cwd: ctx.cwd })
  const running = inFlight.get(key)
  if (running !== undefined) return running
  const started = resolveNow(args, ctx, call)
  inFlight.set(key, started)
  const forget = (): void => {
    if (inFlight.get(key) === started) inFlight.delete(key)
  }
  started.then(forget, forget)
  return started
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
