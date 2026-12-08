import { createHash } from "node:crypto"

/** Builders of the smallest valid bytes of each kind of image. */

/** The lowercase hex SHA-256 of `data`, to compare with what the code under test reports. */
export const sha256 = (data: Buffer | string): string => createHash("sha256").update(data).digest("hex")

/** The kinds of WebP the builders know. */
export type WebpForm = "lossy" | "lossless" | "extended"

const bytesOf = (...parts: Array<Buffer | number[] | string>): Buffer =>
  Buffer.concat(parts.map((part) => (typeof part === "string" ? Buffer.from(part, "latin1") : Buffer.from(part))))

const u16be = (value: number): Buffer => {
  const out = Buffer.alloc(2)
  out.writeUInt16BE(value)
  return out
}

const u16le = (value: number): Buffer => {
  const out = Buffer.alloc(2)
  out.writeUInt16LE(value)
  return out
}

const u32be = (value: number): Buffer => {
  const out = Buffer.alloc(4)
  out.writeUInt32BE(value)
  return out
}

const u32le = (value: number): Buffer => {
  const out = Buffer.alloc(4)
  out.writeUInt32LE(value)
  return out
}

const u24le = (value: number): Buffer => {
  const out = Buffer.alloc(3)
  out.writeUIntLE(value, 0, 3)
  return out
}

/** A PNG: its signature, then the `IHDR` chunk (length, type, 13 bytes of header, a checksum that nothing here reads) and `IEND`. */
export function pngBytes(width: number, height: number): Buffer {
  const header = bytesOf(u32be(width), u32be(height), [8, 2, 0, 0, 0])
  return bytesOf(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    u32be(header.length),
    "IHDR",
    header,
    u32be(0),
    u32be(0),
    "IEND",
    u32be(0),
  )
}

/** A GIF: the signature and version, the logical screen's width and height, then the trailer. */
export function gifBytes(width: number, height: number, version: "87a" | "89a" = "89a"): Buffer {
  return bytesOf(`GIF${version}`, u16le(width), u16le(height), [0, 0, 0], [0x3b])
}

/** What a JPEG built by `jpegBytes` has before its frame, besides the start of image and `APP0`. */
export type JpegOptions = {
  /** Fill bytes (`FF`) put before the frame's marker. */
  fill?: number
  /** Segments of `COM` put before the frame, each with a few bytes of text. */
  segments?: number
  /** The frame's marker; `C0` (baseline) by default. */
  frame?: number
  /** Leaves the frame out: the image ends after the segments (`end`), or its scan begins there (`scan`). */
  without?: "end" | "scan"
}

/** A JPEG: start of image, an `APP0`, the options' segments, then a start of frame and the end of the image. */
export function jpegBytes(width: number, height: number, options: JpegOptions = {}): Buffer {
  const { fill = 0, segments = 0, frame = 0xc0, without } = options
  const app0 = bytesOf([0xff, 0xe0], u16be(16), "JFIF\0", [1, 1, 0], u16be(1), u16be(1), [0, 0])
  const comment = bytesOf([0xff, 0xfe], u16be(2 + 5), "hello")
  const head = bytesOf([0xff, 0xd8], app0, ...Array.from({ length: segments }, () => comment), [0xff, 0x01])
  if (without === "scan") return bytesOf(head, [0xff, 0xda], u16be(8), [1, 1, 0, 0, 63, 0], [0xff, 0xd9])
  if (without === "end") return bytesOf(head, [0xff, 0xd9])
  const components = [1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]
  const sof = bytesOf(
    Array.from({ length: fill }, () => 0xff),
    [0xff, frame],
    u16be(2 + 1 + 4 + 1 + components.length),
    [8],
    u16be(height),
    u16be(width),
    [3],
    components,
  )
  return bytesOf(head, sof, [0xff, 0xd9])
}

/** A WebP of one of its three forms: a RIFF container whose first chunk gives the size as that form does. */
export function webpBytes(form: WebpForm, width: number, height: number): Buffer {
  const chunk = (type: string, body: Buffer): Buffer => bytesOf(type, u32le(body.length), body)
  const padding = Buffer.alloc(8)
  let first: Buffer
  if (form === "lossy") {
    first = chunk("VP8 ", bytesOf([0x30, 0x01, 0x00], [0x9d, 0x01, 0x2a], u16le(width), u16le(height), padding))
  } else if (form === "lossless") {
    first = chunk("VP8L", bytesOf([0x2f], u32le(width - 1 + (height - 1) * 2 ** 14), padding))
  } else {
    first = chunk("VP8X", bytesOf([0x10, 0, 0, 0], u24le(width - 1), u24le(height - 1)))
  }
  return bytesOf("RIFF", u32le(4 + first.length), "WEBP", first)
}

/** `bytes` followed by zeros up to `total` bytes: an image the readers take whose length is chosen. */
export function padded(bytes: Buffer, total: number): Buffer {
  return Buffer.concat([bytes, Buffer.alloc(total - bytes.length)])
}

/** The kinds of image the builders make, with an extension each. */
export const BUILDERS = {
  jpeg: { extension: "jpg", build: (width: number, height: number) => jpegBytes(width, height) },
  png: { extension: "png", build: pngBytes },
  gif: { extension: "gif", build: (width: number, height: number) => gifBytes(width, height) },
  webp: { extension: "webp", build: (width: number, height: number) => webpBytes("lossy", width, height) },
} as const
