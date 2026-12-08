import { hasAt, type ImageKind } from "./kinds"

/** An image's size in pixels. */
export type ImageSize = { width: number; height: number }

/** PNG: an 8-byte signature and the 4-byte length of the first chunk, then its type (`IHDR`), width and height. */
const PNG_IHDR_TYPE = Buffer.from("IHDR", "latin1")
const PNG_IHDR_TYPE_OFFSET = 12
const PNG_WIDTH_OFFSET = 16
const PNG_HEIGHT_OFFSET = 20
const PNG_DIMENSION_BYTES = 4

/** GIF: after the 6-byte `GIF87a` or `GIF89a`, the logical screen's width and height. */
const GIF_WIDTH_OFFSET = 6
const GIF_HEIGHT_OFFSET = 8
const GIF_DIMENSION_BYTES = 2

/** JPEG: segments follow the 2-byte start of image, each as `FF`, a marker, and (but for the stand-alone ones) a length. */
const JPEG_FIRST_SEGMENT = 2
const JPEG_MARKER_PREFIX = 0xff
/** The markers that end the walk before any frame: end of image and start of scan. */
const JPEG_END_OF_IMAGE = 0xd9
const JPEG_START_OF_SCAN = 0xda
/** The markers that stand alone, with no length: the restarts, `TEM` and start of image. */
const JPEG_TEM = 0x01
const JPEG_RESTART_FIRST = 0xd0
const JPEG_RESTART_LAST = 0xd7
const JPEG_START_OF_IMAGE = 0xd8
/** The start-of-frame markers are `C0` to `CF` but for the three that are not frames: `C4` (Huffman tables), `C8` (reserved) and `CC` (arithmetic-coding conditioning). */
const JPEG_FRAME_FIRST = 0xc0
const JPEG_FRAME_LAST = 0xcf
const JPEG_NOT_FRAMES: ReadonlySet<number> = new Set([0xc4, 0xc8, 0xcc])
const JPEG_LENGTH_BYTES = 2
/** From the start of a frame's length field: the length, one byte of precision, then height and width. */
const JPEG_FRAME_HEIGHT_OFFSET = 3
const JPEG_FRAME_WIDTH_OFFSET = 5
const JPEG_FRAME_FIELDS_END = 7

/** WebP: after `RIFF`, the 4-byte size and `WEBP`, the first chunk's type, then its 4-byte size and its data from 20. */
const WEBP_CHUNK_TYPE_OFFSET = 12
const WEBP_LOSSY_TYPE = Buffer.from("VP8 ", "latin1")
const WEBP_LOSSLESS_TYPE = Buffer.from("VP8L", "latin1")
const WEBP_EXTENDED_TYPE = Buffer.from("VP8X", "latin1")
/** Lossy data: a 3-byte frame tag, the start code, then width and height as 16 bits each. */
const WEBP_LOSSY_START_CODE = Buffer.from([0x9d, 0x01, 0x2a])
const WEBP_LOSSY_START_CODE_OFFSET = 23
const WEBP_LOSSY_WIDTH_OFFSET = 26
const WEBP_LOSSY_HEIGHT_OFFSET = 28
const WEBP_LOSSY_FIELDS_END = 30
/** A lossy or lossless size is 14 bits; in a lossy one the two bits above are a scaling hint. */
const WEBP_DIMENSION_MASK = 0x3fff
/** Lossless data: a signature byte, then a 32-bit field of two sizes. */
const WEBP_LOSSLESS_SIGNATURE = 0x2f
const WEBP_LOSSLESS_SIGNATURE_OFFSET = 20
const WEBP_LOSSLESS_SIZE_OFFSET = 21
const WEBP_LOSSLESS_FIELDS_END = 25
const WEBP_LOSSLESS_HEIGHT_SHIFT = 14
/** Extended data: 4 bytes of flags, then width and height as 24 bits each. */
const WEBP_EXTENDED_WIDTH_OFFSET = 24
const WEBP_EXTENDED_HEIGHT_OFFSET = 27
const WEBP_EXTENDED_DIMENSION_BYTES = 3
const WEBP_EXTENDED_FIELDS_END = 30

function pngSize(bytes: Buffer): ImageSize | undefined {
  if (bytes.length < PNG_HEIGHT_OFFSET + PNG_DIMENSION_BYTES || !hasAt(bytes, PNG_IHDR_TYPE_OFFSET, PNG_IHDR_TYPE))
    return undefined
  return { width: bytes.readUInt32BE(PNG_WIDTH_OFFSET), height: bytes.readUInt32BE(PNG_HEIGHT_OFFSET) }
}

function gifSize(bytes: Buffer): ImageSize | undefined {
  if (bytes.length < GIF_HEIGHT_OFFSET + GIF_DIMENSION_BYTES) return undefined
  return { width: bytes.readUInt16LE(GIF_WIDTH_OFFSET), height: bytes.readUInt16LE(GIF_HEIGHT_OFFSET) }
}

function hasLength(marker: number): boolean {
  return !(
    marker === JPEG_TEM ||
    marker === JPEG_START_OF_IMAGE ||
    (marker >= JPEG_RESTART_FIRST && marker <= JPEG_RESTART_LAST)
  )
}

function isFrame(marker: number): boolean {
  return marker >= JPEG_FRAME_FIRST && marker <= JPEG_FRAME_LAST && !JPEG_NOT_FRAMES.has(marker)
}

/**
 * Walks the segments after the start of image to the first frame; ends without a size at the end of the image, a scan
 * or the bytes.
 */
function jpegSize(bytes: Buffer): ImageSize | undefined {
  let at = JPEG_FIRST_SEGMENT
  while (at < bytes.length) {
    if (bytes[at] !== JPEG_MARKER_PREFIX) return undefined
    while (bytes[at] === JPEG_MARKER_PREFIX) at += 1
    const marker = bytes[at]
    at += 1
    if (marker === undefined || marker === JPEG_END_OF_IMAGE || marker === JPEG_START_OF_SCAN) return undefined
    if (!hasLength(marker)) continue
    if (at + JPEG_LENGTH_BYTES > bytes.length) return undefined
    const length = bytes.readUInt16BE(at)
    if (length < JPEG_LENGTH_BYTES) return undefined
    if (isFrame(marker)) {
      if (at + JPEG_FRAME_FIELDS_END > bytes.length) return undefined
      return {
        height: bytes.readUInt16BE(at + JPEG_FRAME_HEIGHT_OFFSET),
        width: bytes.readUInt16BE(at + JPEG_FRAME_WIDTH_OFFSET),
      }
    }
    at += length
  }
  return undefined
}

function lossySize(bytes: Buffer): ImageSize | undefined {
  if (bytes.length < WEBP_LOSSY_FIELDS_END || !hasAt(bytes, WEBP_LOSSY_START_CODE_OFFSET, WEBP_LOSSY_START_CODE)) {
    return undefined
  }
  return {
    width: bytes.readUInt16LE(WEBP_LOSSY_WIDTH_OFFSET) & WEBP_DIMENSION_MASK,
    height: bytes.readUInt16LE(WEBP_LOSSY_HEIGHT_OFFSET) & WEBP_DIMENSION_MASK,
  }
}

/** The size is two fields of 14 bits, each one less than the size, packed from the lowest bit. */
function losslessSize(bytes: Buffer): ImageSize | undefined {
  if (bytes.length < WEBP_LOSSLESS_FIELDS_END || bytes[WEBP_LOSSLESS_SIGNATURE_OFFSET] !== WEBP_LOSSLESS_SIGNATURE) {
    return undefined
  }
  const packed = bytes.readUInt32LE(WEBP_LOSSLESS_SIZE_OFFSET)
  return {
    width: (packed & WEBP_DIMENSION_MASK) + 1,
    height: ((packed >>> WEBP_LOSSLESS_HEIGHT_SHIFT) & WEBP_DIMENSION_MASK) + 1,
  }
}

function extendedSize(bytes: Buffer): ImageSize | undefined {
  if (bytes.length < WEBP_EXTENDED_FIELDS_END) return undefined
  return {
    width: bytes.readUIntLE(WEBP_EXTENDED_WIDTH_OFFSET, WEBP_EXTENDED_DIMENSION_BYTES) + 1,
    height: bytes.readUIntLE(WEBP_EXTENDED_HEIGHT_OFFSET, WEBP_EXTENDED_DIMENSION_BYTES) + 1,
  }
}

function webpSize(bytes: Buffer): ImageSize | undefined {
  if (hasAt(bytes, WEBP_CHUNK_TYPE_OFFSET, WEBP_LOSSY_TYPE)) return lossySize(bytes)
  if (hasAt(bytes, WEBP_CHUNK_TYPE_OFFSET, WEBP_LOSSLESS_TYPE)) return losslessSize(bytes)
  if (hasAt(bytes, WEBP_CHUNK_TYPE_OFFSET, WEBP_EXTENDED_TYPE)) return extendedSize(bytes)
  return undefined
}

const READERS: Readonly<Record<ImageKind, (bytes: Buffer) => ImageSize | undefined>> = {
  jpeg: jpegSize,
  png: pngSize,
  gif: gifSize,
  webp: webpSize,
}

/**
 * The size in pixels the bytes of an image of `kind` give, or `undefined` when they give none or give a width or a
 * height of 0. The rotation an EXIF tag asks for is not applied: the size is the one the file is stored at.
 */
export function pixelSize(kind: ImageKind, bytes: Buffer): ImageSize | undefined {
  const size = READERS[kind](bytes)
  return size !== undefined && size.width > 0 && size.height > 0 ? size : undefined
}
