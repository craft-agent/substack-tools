import { describe, expect, test } from "bun:test"
import { gifBytes, jpegBytes, pngBytes, webpBytes, type WebpForm } from "./images.testing"
import { pixelSize } from "./size"

/** What a built JPEG has after its frame's width: the three components' nine bytes, their count and the end of the image. */
const FRAME_TAIL_BYTES = 9 + 1 + 2

const SIZES = [
  [1, 1],
  [4200, 6300],
  [3, 65535],
] as const

describe("pixelSize", () => {
  test("PNG: the IHDR chunk, 32 bits each", () => {
    for (const [width, height] of [...SIZES, [0xffffffff, 0xfffffffe]] as const) {
      expect(pixelSize("png", pngBytes(width, height))).toEqual({ width, height })
    }
  })

  test("GIF: 16 bits each, little-endian, in both versions", () => {
    for (const [width, height] of SIZES) {
      expect(pixelSize("gif", gifBytes(width, height, "87a"))).toEqual({ width, height })
      expect(pixelSize("gif", gifBytes(width, height, "89a"))).toEqual({ width, height })
    }
    expect(pixelSize("gif", gifBytes(0x0102, 0x0304))).toEqual({ width: 0x0102, height: 0x0304 })
  })

  test("JPEG: the first frame, height before width", () => {
    for (const [width, height] of [...SIZES, [65535, 65535]] as const) {
      expect(pixelSize("jpeg", jpegBytes(width, height))).toEqual({ width, height })
    }
  })

  test("JPEG: fill bytes and several segments before the frame", () => {
    expect(pixelSize("jpeg", jpegBytes(640, 480, { fill: 5, segments: 4 }))).toEqual({ width: 640, height: 480 })
    expect(pixelSize("jpeg", jpegBytes(640, 480, { segments: 300 }))).toEqual({ width: 640, height: 480 })
  })

  test("JPEG: every start of frame, and none of the markers that only look like one", () => {
    for (const frame of [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]) {
      expect(pixelSize("jpeg", jpegBytes(7, 9, { frame }))).toEqual({ width: 7, height: 9 })
    }
    for (const frame of [0xc4, 0xc8, 0xcc, 0xdb, 0xe1]) {
      expect(pixelSize("jpeg", jpegBytes(7, 9, { frame }))).toBeUndefined()
    }
  })

  test("JPEG: no frame before the end of the image, a scan or the bytes", () => {
    expect(pixelSize("jpeg", jpegBytes(7, 9, { without: "end" }))).toBeUndefined()
    expect(pixelSize("jpeg", jpegBytes(7, 9, { without: "scan" }))).toBeUndefined()
    expect(pixelSize("jpeg", jpegBytes(7, 9, { without: "end" }).subarray(0, -2))).toBeUndefined()
    expect(pixelSize("jpeg", Buffer.from([0xff, 0xd8, 0xff]))).toBeUndefined()
  })

  test("JPEG: bytes that are not segments, or a length that cannot be", () => {
    expect(pixelSize("jpeg", Buffer.from([0xff, 0xd8, 0x12, 0x34, 0x56, 0x78]))).toBeUndefined()
    expect(pixelSize("jpeg", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0xff, 0xc0]))).toBeUndefined()
  })

  test("WebP: each of its three forms, within what each holds", () => {
    const largest: Record<WebpForm, [number, number]> = {
      lossy: [16383, 16383],
      lossless: [16384, 16384],
      extended: [2 ** 24, 2 ** 24],
    }
    for (const form of ["lossy", "lossless", "extended"] as const) {
      for (const [width, height] of [...SIZES.filter(([, h]) => h <= largest[form][1]), largest[form]]) {
        expect(pixelSize("webp", webpBytes(form, width, height))).toEqual({ width, height })
      }
    }
    expect(pixelSize("webp", webpBytes("lossless", 16384, 1))).toEqual({ width: 16384, height: 1 })
    expect(pixelSize("webp", webpBytes("lossless", 1, 16384))).toEqual({ width: 1, height: 16384 })
  })

  test("WebP lossy: the two bits above each size are a scale, not size", () => {
    const bytes = webpBytes("lossy", 321, 123)
    bytes.writeUInt16LE(321 | 0xc000, 26)
    bytes.writeUInt16LE(123 | 0x4000, 28)
    expect(pixelSize("webp", bytes)).toEqual({ width: 321, height: 123 })
  })

  test("a zero width or height is no size", () => {
    expect(pixelSize("png", pngBytes(0, 5))).toBeUndefined()
    expect(pixelSize("png", pngBytes(5, 0))).toBeUndefined()
    expect(pixelSize("gif", gifBytes(0, 5))).toBeUndefined()
    expect(pixelSize("gif", gifBytes(5, 0))).toBeUndefined()
    expect(pixelSize("jpeg", jpegBytes(0, 5))).toBeUndefined()
    expect(pixelSize("jpeg", jpegBytes(5, 0))).toBeUndefined()
    expect(pixelSize("webp", webpBytes("lossy", 0, 5))).toBeUndefined()
    expect(pixelSize("webp", webpBytes("lossy", 5, 0))).toBeUndefined()
  })

  test("a first chunk that gives no size", () => {
    const other = webpBytes("lossy", 3, 3)
    other.write("ALPH", 12, "latin1")
    expect(pixelSize("webp", other)).toBeUndefined()
    const noStartCode = webpBytes("lossy", 3, 3)
    noStartCode[23] = 0
    expect(pixelSize("webp", noStartCode)).toBeUndefined()
    const noLosslessByte = webpBytes("lossless", 3, 3)
    noLosslessByte[20] = 0
    expect(pixelSize("webp", noLosslessByte)).toBeUndefined()
    expect(
      pixelSize("png", Buffer.concat([pngBytes(3, 3).subarray(0, 12), Buffer.from("IDAT"), Buffer.alloc(16)])),
    ).toBeUndefined()
  })

  test("truncated bytes of each kind give a size or none, never an error or another size", () => {
    const jpeg = jpegBytes(40, 50, { fill: 2, segments: 2 })
    // The shortest prefix that holds the size: where the last field of the size ends, by each format's layout.
    const cases = [
      { kind: "png", bytes: pngBytes(40, 50), shortest: 24 },
      { kind: "gif", bytes: gifBytes(40, 50), shortest: 10 },
      { kind: "jpeg", bytes: jpeg, shortest: jpeg.length - FRAME_TAIL_BYTES },
      { kind: "webp", bytes: webpBytes("lossy", 40, 50), shortest: 30 },
      { kind: "webp", bytes: webpBytes("lossless", 40, 50), shortest: 25 },
      { kind: "webp", bytes: webpBytes("extended", 40, 50), shortest: 30 },
    ] as const
    for (const { kind, bytes, shortest } of cases) {
      for (let length = 0; length <= bytes.length; length++) {
        const size = pixelSize(kind, bytes.subarray(0, length))
        expect(size).toEqual(length < shortest ? undefined : { width: 40, height: 50 })
      }
    }
  })
})
