import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { isRecord } from "../describe"
import { ToolError } from "../errors"
import type { SubstackClient } from "../substack/client"
import { failure } from "../substack/client-reply"
import type { StagedImage } from "./stage"

/** The endpoint an image is uploaded to, under a publication's API. */
const UPLOAD_PATH = "/image"

/** The one form field an upload carries. */
const UPLOAD_FIELD = "image"

/** Whether `value` is an address that parses as `https:`. */
function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:"
  } catch {
    return false
  }
}

/**
 * The bytes of a staged copy, which must still be the ones that were checked; the error names no path and holds none
 * of the bytes.
 */
async function checkedBytes(image: StagedImage): Promise<Buffer> {
  const bytes = await readFile(image.copy).catch((cause: unknown) => {
    throw new ToolError("internal_error", "A staged image could not be read back; nothing was sent.", { cause })
  })
  if (createHash("sha256").update(bytes).digest("hex") !== image.sha256) {
    throw new ToolError("internal_error", "A staged image changed after it was checked; nothing was sent.")
  }
  return bytes
}

/**
 * Uploads one staged image through `client.sendForm` to `<api>/image` (`api` is a publication's
 * `https://<subdomain>.substack.com/api/v1`) as the one field `image`, `data:<mime>;base64,<the copy's bytes>`.
 * It reads the copy, and refuses with `internal_error` when its bytes no longer hash to `image.sha256`.
 * Gives the address Substack answers with. Nothing of the bytes or the data URI is in any error.
 */
export async function uploadImage(client: SubstackClient, api: string, image: StagedImage): Promise<string> {
  const bytes = await checkedBytes(image)
  const dataUri = `data:${image.mime};base64,${bytes.toString("base64")}`
  const reply = await client.sendForm(`${api}${UPLOAD_PATH}`, { [UPLOAD_FIELD]: dataUri })
  const url = isRecord(reply) ? reply.url : undefined
  if (typeof url !== "string" || !isHttpsUrl(url)) {
    throw failure(
      "upstream_error",
      "image_reply",
      "Substack accepted the image but gave no address for it, so nothing can point at it.",
    )
  }
  return url
}
