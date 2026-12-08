import { isRecord } from "../describe"
import { isToolError, ToolError, type ErrorDetails } from "../errors"
import { fillImage } from "../images/fill"
import { imageScope } from "../images/scope"
import { stageImages, type StagedImage } from "../images/stage"
import { uploadImage } from "../images/upload"
import { isPositiveInteger } from "../posts/shape"
import { requireRuntime } from "../runtime"
import type { SubstackCall } from "../substack/call"
import type { SubstackClient } from "../substack/client"
import { failure } from "../substack/client-reply"
import {
  namedPublication,
  ownSubstackHost,
  publicationSummary,
  signedInPublication,
  type OwnPublication,
} from "../substack/own-publication"
import type { WriteEntry } from "../substack/outbox"
import type { ToolContext } from "../tool"
import type { LocalImage } from "../document/from-markdown"
import { planCreate, type CreatePlan } from "./create-plan"
import { shapeDraft } from "./shape"
import { DRAFT_CREATE_ID, PRIVATE_DRAFT_NOTE, type DraftCreateInput, type DraftCreateOutput } from "./write-schemas"

/** The ledger's name for the upload of one image, which changes nothing a reader could see by itself. */
const UPLOAD_STEP = "upload_image"

/** The ledger's name for the request that creates the draft, which is the write itself. */
const CREATE_STEP = "create_draft"

/**
 * How far before the call's start a draft may have been created and still be taken for this call's: the clocks of
 * this machine and of Substack differ.
 */
export const LOOK_MARGIN_MS = 60_000

/** The newest drafts the look afterwards reads. */
const LOOK_LIMIT = 10

/**
 * What the look afterwards found: a draft with the title that was sent (`draft` is its id), none, or nothing
 * readable.
 */
type Look = { outcome: "found"; draft: number } | { outcome: "not_found" } | { outcome: "failed" }

/** What the look showed, as a hint: what was seen, never what happened. */
function lookHint(look: Look): string {
  switch (look.outcome) {
    case "found":
      return `Hint only: a draft with this title is listed now, id ${look.draft}.`
    case "not_found":
      return "Hint only: no draft with this title is listed yet."
    case "failed":
      return "Hint only: the drafts could not be read afterwards."
  }
}

/** The message of an image whose upload may or may not have reached Substack's image store. */
const IMAGE_UPLOAD_MESSAGE =
  "An image may or may not have reached Substack's image store: its upload did not finish. Nothing was saved to a draft, so the call can be made again; `details.image` names the image."

/** The drafts of a reply: a list, or an object whose `posts` is one. */
function listedDrafts(reply: unknown): unknown[] | undefined {
  const list = Array.isArray(reply) ? reply : isRecord(reply) ? reply.posts : undefined
  return Array.isArray(list) ? (list as unknown[]) : undefined
}

/** Whether `created` is a time not before `since` (epoch ms). */
function createdSince(created: unknown, since: number): boolean {
  return typeof created === "string" && Date.parse(created) >= since
}

/**
 * One look at the newest drafts for the one that was just sent: its `draft_title` is the title sent and it was
 * created not before `since` (epoch ms). It never throws: whatever goes wrong is `failed`.
 */
async function lookForDraft(client: SubstackClient, own: OwnPublication, title: string, since: number): Promise<Look> {
  try {
    const items = listedDrafts(await client.get(`${own.api}/drafts?filter=draft&offset=0&limit=${LOOK_LIMIT}`))
    if (items === undefined) return { outcome: "failed" }
    for (const item of items) {
      if (
        isRecord(item) &&
        isPositiveInteger(item.id) &&
        item.draft_title === title &&
        createdSince(item.draft_created_at, since)
      ) {
        return { outcome: "found", draft: item.id }
      }
    }
    return { outcome: "not_found" }
  } catch {
    return { outcome: "failed" }
  }
}

/** The error of a draft that may have been created: what the client said, what the look showed, and what to do. */
function uncertainDraft(error: ToolError, look: Look): ToolError {
  const { reason, status } = error.details ?? {}
  const details: ErrorDetails = {
    ...(typeof reason === "string" && { reason }),
    ...(typeof status === "number" && { status }),
    step: CREATE_STEP,
    look: look.outcome,
    ...(look.outcome === "found" && { draft: look.draft }),
  }
  const message =
    `${error.message} The draft may have been created. ${lookHint(look)} ` +
    "Read the drafts with `substack_draft_read` `list`, and do not create this draft again before a person has looked."
  return new ToolError("uncertain", message, { cause: error, details })
}

/**
 * An upload that failed as `uncertain` is no write that happened: nothing points at the image yet, so it is a
 * failure the call can be repeated after.
 */
function imageUploadFailure(error: unknown, image: StagedImage): unknown {
  if (!isToolError(error) || error.code !== "uncertain") return error
  return new ToolError("upstream_error", IMAGE_UPLOAD_MESSAGE, {
    cause: error,
    details: { reason: "image_upload", image: image.named[0] ?? "" },
  })
}

/** Uploads each staged image once and writes its address into every node that names it. */
async function uploadImages(
  client: SubstackClient,
  entry: WriteEntry,
  api: string,
  staged: readonly StagedImage[],
  localImages: readonly LocalImage[],
): Promise<void> {
  for (const image of staged) {
    const url = await entry
      .step(UPLOAD_STEP, { decisive: false }, () => uploadImage(client, api, image))
      .catch((error: unknown) => {
        throw imageUploadFailure(error, image)
      })
    for (const local of localImages) {
      if (image.named.includes(local.path)) fillImage(local.image, image, url)
    }
  }
}

/**
 * Sends the draft, once. A reply that is no draft is `uncertain`, since Substack answered and the draft may exist. An
 * `uncertain` failure of the request gets one look at the newest drafts before it is thrown; any other failure passes
 * through as it is.
 */
async function sendDraft(
  client: SubstackClient,
  entry: WriteEntry,
  own: OwnPublication,
  userId: number,
  plan: CreatePlan,
  since: number,
): Promise<Record<string, unknown> & { id: number }> {
  const body = {
    draft_title: plan.title,
    draft_subtitle: plan.subtitle,
    draft_body: JSON.stringify(plan.document),
    draft_bylines: [{ id: userId, is_guest: false }],
    audience: plan.audience,
    draft_section_id: null,
    section_chosen: true,
    write_comment_permissions: "everyone",
  }
  try {
    return await entry.step(CREATE_STEP, { decisive: true }, async () => {
      const reply = await client.send("POST", `${own.api}/drafts`, body)
      if (!isRecord(reply) || !isPositiveInteger(reply.id)) {
        throw failure(
          "uncertain",
          "unexpected_reply",
          "Substack answered the request to create the draft with something that is not a draft.",
        )
      }
      return { ...reply, id: reply.id }
    })
  } catch (error) {
    if (!isToolError(error) || error.code !== "uncertain") throw error
    throw uncertainDraft(error, await lookForDraft(client, own, plan.title, since))
  }
}

/**
 * Creates the draft as one write call: finds the account's publication and the signed-in user from one profile
 * request, copies and uploads the local images, then sends the draft once. The ledger of the write is removed when it
 * ends known and kept when the draft step is `uncertain` or never answered. Nothing is retried, and no message,
 * error or ledger holds the title or the body. Local arguments are checked again here and refuse before a request.
 */
export async function createDraft(
  args: DraftCreateInput,
  ctx: ToolContext,
  call: SubstackCall,
): Promise<DraftCreateOutput> {
  const plan = planCreate(args)
  const named = namedPublication(args.publication)
  const scope = imageScope(ctx)
  const { runtime } = requireRuntime(ctx, "Writes")
  const since = runtime.now() - LOOK_MARGIN_MS

  const { account, result } = await call({ account: args.account, kind: "write" }, async (client, outbox) => {
    const { own, userId } = await signedInPublication(client, named)
    const entry = await outbox.begin({ tool: DRAFT_CREATE_ID, publication: ownSubstackHost(own) })
    try {
      const staged = await stageImages(plan.paths, scope, entry.dir)
      await uploadImages(client, entry, own.api, staged, plan.localImages)
      const reply = await sendDraft(client, entry, own, userId, plan, since)
      return { own, reply, images: staged.length }
    } finally {
      await entry.close()
    }
  })
  return {
    account,
    publication: publicationSummary(result.own),
    draft: shapeDraft(result.reply, result.own),
    images: result.images,
    note: PRIVATE_DRAFT_NOTE,
  }
}
