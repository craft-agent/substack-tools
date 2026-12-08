import { ToolError } from "../errors"
import { imageScope } from "../images/scope"
import { locateImages } from "../images/locate"
import type { ToolContext } from "../tool"
import { planBody } from "./body-plan"
import { titleOf } from "./create-plan"
import { draftId } from "./draft-id"
import { REVISION_LENGTH } from "./revision"
import type { DraftUpdateInput } from "./update-schemas"
import type { Audience } from "./write-schemas"

/** What a revision is written as: `REVISION_LENGTH` lowercase hex characters. */
const REVISION = new RegExp(`^[0-9a-f]{${REVISION_LENGTH}}$`)

/** What a call to change a draft is, worked out from its arguments alone: no request, and no file is opened. */
export type UpdatePlan = {
  /** The draft's id. */
  id: number
  /** The revision the call names, in its right form. */
  revision: string
  /** The new title, trimmed and not blank; absent when the title is not changed. */
  title?: string
  /** The new subtitle, trimmed; empty when it is cleared, absent when it is not changed. */
  subtitle?: string
  audience?: Audience
  /** The new body as Markdown, as given; absent when the body is not changed. */
  markdown?: string
  /** Whether the new body may lose or alter the nodes the draft carries whole, or add ones it did not have. */
  replaceUnsupported: boolean
  /** The distinct paths of the local images the Markdown names, as written; none without Markdown. */
  paths: string[]
}

/** The `invalid_argument` of a call that names no change; it echoes nothing. */
function nothingToChange(): ToolError {
  return new ToolError(
    "invalid_argument",
    "The call changes nothing: give at least one of `title`, `subtitle`, `markdown` and `audience`.",
  )
}

/** The refusal of a `replace_unsupported` that has no body to apply to. */
function replaceWithoutBody(): ToolError {
  return new ToolError(
    "invalid_argument",
    "`replace_unsupported` goes with `markdown`: it says what a new body may lose.",
  )
}

/** The refusal of a revision that is not one: it is never echoed. */
function malformedRevision(): ToolError {
  return new ToolError(
    "invalid_argument",
    `\`revision\` must be the ${REVISION_LENGTH} lowercase hex characters \`substack_draft_read\` \`view\` gave for the draft.`,
  )
}

/**
 * The plan of a call: the draft's id, the revision it names, the fields it changes (trimmed) and the local images its
 * Markdown names. `invalid_argument` for a draft that is no id, a revision that is not one, a call that changes
 * nothing, `replace_unsupported` without Markdown, a blank title, a blank body and Markdown that has no form in the
 * document. The same arguments give the same plan.
 */
export function planUpdate(args: DraftUpdateInput): UpdatePlan {
  const id = draftId(args.draft)
  if (!REVISION.test(args.revision)) throw malformedRevision()
  if (
    args.title === undefined &&
    args.subtitle === undefined &&
    args.markdown === undefined &&
    args.audience === undefined
  ) {
    throw nothingToChange()
  }
  if (args.replace_unsupported !== undefined && args.markdown === undefined) throw replaceWithoutBody()
  return {
    id,
    revision: args.revision,
    ...(args.title !== undefined && { title: titleOf(args.title) }),
    ...(args.subtitle !== undefined && { subtitle: args.subtitle.trim() }),
    ...(args.audience !== undefined && { audience: args.audience }),
    ...(args.markdown !== undefined && { markdown: args.markdown }),
    replaceUnsupported: args.replace_unsupported === true,
    paths: args.markdown === undefined ? [] : planBody(args.markdown).paths,
  }
}

/**
 * Refuses a call no answer may let run, before anyone is asked: what `planUpdate` refuses, and a local image outside
 * the directories images may come from or one that may never be read. It reads no file's bytes and contacts nothing.
 */
export async function gateUpdate(args: DraftUpdateInput, ctx: ToolContext): Promise<void> {
  const plan = planUpdate(args)
  await locateImages(plan.paths, imageScope(ctx))
}
