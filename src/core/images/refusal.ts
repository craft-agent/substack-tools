import { ToolError } from "../errors"
import { MAX_IMAGE_BYTES, MAX_IMAGES } from "./limits"

/** Why a file is refused as an image; the `details.reason` of the error. */
export type ImageRefusal =
  | "not_a_local_path"
  | "not_found"
  | "outside_upload_dirs"
  | "sensitive"
  | "not_an_image_name"
  | "not_a_file"
  | "empty"
  | "too_large"
  | "not_an_image"
  | "too_many"

const BYTES_PER_MIB = 1024 * 1024

/** What to do about each refusal, in one sentence that names no path the caller did not give. */
const MESSAGES: Readonly<Record<ImageRefusal, string>> = {
  not_a_local_path: "A local image's path must be absolute or start with ~/; give such a path.",
  not_found: "No file exists at the image's path; give the path of a file that exists.",
  outside_upload_dirs:
    "The image is outside the directories images may be read from (the upload_dirs setting, by default the working directory); use a file inside one.",
  sensitive:
    "The image is a file or in a folder that holds credentials, keys or databases, which are never uploaded; use another file.",
  not_an_image_name: "The image's name must end in .jpg, .jpeg, .png, .gif or .webp; use such a file.",
  not_a_file: "The image is not a regular file; use a plain image file, not a folder, a link or a device.",
  empty: "The image file is empty; use a file that holds an image.",
  too_large: `The image is larger than ${MAX_IMAGE_BYTES / BYTES_PER_MIB} MiB; use a smaller file.`,
  not_an_image:
    "The image's bytes are not a JPEG, PNG, GIF or WebP that gives a size, whatever its name says; use a valid image file.",
  too_many: `A write carries at most ${MAX_IMAGES} images; use fewer files.`,
}

/** The refusal of one file: `invalid_argument` with `details.reason` and `details.image`, the path as the caller named it. */
export function refusal(reason: ImageRefusal, image: string, message: string = MESSAGES[reason]): ToolError {
  return new ToolError("invalid_argument", message, { details: { reason, image } })
}

/** A file inside the scope that the filesystem will not read: `forbidden`, `details.reason` `unreadable`. */
export function unreadable(image: string): ToolError {
  return new ToolError(
    "forbidden",
    "The image cannot be read by this process; check its permissions or use another file.",
    { details: { reason: "unreadable", image } },
  )
}

/** The filesystem errors a step turns into a refusal, by `code`; any other failure of the step is `unreadable`. */
export type FailureReasons = Readonly<Record<string, ImageRefusal>>

/** The refusal or `unreadable` error a filesystem failure of `image` stands for, by the step's `reasons`. */
export function fileFailure(error: unknown, image: string, reasons: FailureReasons): ToolError {
  const code = (error as { code?: unknown } | null)?.code
  const reason = typeof code === "string" ? reasons[code] : undefined
  return reason === undefined ? unreadable(image) : refusal(reason, image)
}
