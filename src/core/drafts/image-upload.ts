import { isToolError, ToolError } from "../errors"
import type { LocalImage } from "../document/from-markdown"
import { fillImage } from "../images/fill"
import type { StagedImage } from "../images/stage"
import { uploadImage } from "../images/upload"
import type { SubstackClient } from "../substack/client"
import type { WriteEntry } from "../substack/outbox"

/** The ledger's name for the upload of one image, which changes nothing a reader could see by itself. */
const UPLOAD_STEP = "upload_image"

/** The message of an image whose upload may or may not have reached Substack's image store. */
const IMAGE_UPLOAD_MESSAGE =
  "An image may or may not have reached Substack's image store: its upload did not finish. Nothing was saved to a draft, so the call can be made again; `details.image` names the image."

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
export async function uploadImages(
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
