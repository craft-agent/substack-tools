import { extname } from "node:path"

/** The kinds of image a draft may carry. */
export type ImageKind = "jpeg" | "png" | "gif" | "webp"

/** What a kind is called outside this package: the extension a copy is stored under and the media type it is sent as. */
export type ImageFormat = { extension: string; mime: string }

/** Each kind's canonical extension (without the dot) and media type. */
export const IMAGE_FORMATS: Readonly<Record<ImageKind, ImageFormat>> = {
  jpeg: { extension: "jpg", mime: "image/jpeg" },
  png: { extension: "png", mime: "image/png" },
  gif: { extension: "gif", mime: "image/gif" },
  webp: { extension: "webp", mime: "image/webp" },
}

/** The kind each file extension (lower case, with the dot) names. */
const KIND_OF_EXTENSION: ReadonlyMap<string, ImageKind> = new Map([
  [".jpg", "jpeg"],
  [".jpeg", "jpeg"],
  [".png", "png"],
  [".gif", "gif"],
  [".webp", "webp"],
])

/** How many leading bytes tell every kind's signature: `RIFF`, a 4-byte size and `WEBP` are the longest, 12. */
export const SIGNATURE_BYTES = 12

/** The start-of-image marker `FF D8` and the `FF` that begins the next marker. */
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff])
/** `\x89PNG\r\n\x1a\n`. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const GIF_SIGNATURES = [Buffer.from("GIF87a", "latin1"), Buffer.from("GIF89a", "latin1")]
const RIFF_SIGNATURE = Buffer.from("RIFF", "latin1")
const WEBP_FORM = Buffer.from("WEBP", "latin1")
/** Where a WebP's form name sits: after `RIFF` and the four bytes of size. */
const WEBP_FORM_OFFSET = 8

/** The kind a file's name says, by its extension in any case; `undefined` when it names none. */
export function kindOfName(path: string): ImageKind | undefined {
  return KIND_OF_EXTENSION.get(extname(path).toLowerCase())
}

/** Whether `bytes` hold `expected` from `offset` on. */
export function hasAt(bytes: Buffer, offset: number, expected: Buffer): boolean {
  return bytes.subarray(offset, offset + expected.length).equals(expected)
}

/** Whether `bytes` start with the signature of `kind`. */
export function hasSignature(kind: ImageKind, bytes: Buffer): boolean {
  switch (kind) {
    case "jpeg":
      return hasAt(bytes, 0, JPEG_SIGNATURE)
    case "png":
      return hasAt(bytes, 0, PNG_SIGNATURE)
    case "gif":
      return GIF_SIGNATURES.some((signature) => hasAt(bytes, 0, signature))
    case "webp":
      return hasAt(bytes, 0, RIFF_SIGNATURE) && hasAt(bytes, WEBP_FORM_OFFSET, WEBP_FORM)
  }
}
