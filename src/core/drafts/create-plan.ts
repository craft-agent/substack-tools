import { ToolError } from "../errors"
import { imageScope } from "../images/scope"
import { locateImages } from "../images/locate"
import type { ToolContext } from "../tool"
import { planBody, type BodyPlan } from "./body-plan"
import { DEFAULT_AUDIENCE, type Audience, type DraftCreateInput } from "./write-schemas"

/** What a call to create a draft is, worked out from its arguments alone: no request, and no file is opened. */
export type CreatePlan = BodyPlan & {
  /** The title, trimmed and not blank. */
  title: string
  /** The subtitle, trimmed; empty when there is none. */
  subtitle: string
  audience: Audience
}

/** The title of a call: trimmed, `invalid_argument` when nothing is left. */
export function titleOf(title: string): string {
  const trimmed = title.trim()
  if (trimmed === "") throw new ToolError("invalid_argument", "The title is blank; a draft needs a title.")
  return trimmed
}

/**
 * The plan of a call: the title and subtitle trimmed, the audience, and the document the Markdown makes with the
 * local images it names (see `planBody`). `invalid_argument` for a blank title or body and for Markdown that has no
 * form in the document. The same arguments give the same plan.
 */
export function planCreate(args: DraftCreateInput): CreatePlan {
  const title = titleOf(args.title)
  return {
    ...planBody(args.markdown),
    title,
    subtitle: args.subtitle?.trim() ?? "",
    audience: args.audience ?? DEFAULT_AUDIENCE,
  }
}

/**
 * Refuses a call no answer may let run, before anyone is asked: what `planCreate` refuses, and a local image outside
 * the directories images may come from or one that may never be read. It reads no file's bytes and contacts nothing.
 */
export async function gateCreate(args: DraftCreateInput, ctx: ToolContext): Promise<void> {
  const plan = planCreate(args)
  await locateImages(plan.paths, imageScope(ctx))
}
