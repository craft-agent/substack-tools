import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { lstat, open, type FileHandle } from "node:fs/promises"
import { basename } from "node:path"
import { isToolError } from "../errors"
import { hasSignature, SIGNATURE_BYTES, type ImageKind } from "./kinds"
import { MAX_IMAGE_BYTES } from "./limits"
import { locateImages, type Located } from "./locate"
import { fileFailure, refusal, unreadable, type FailureReasons } from "./refusal"
import { throwIfAborted, type ImageScope } from "./scope"

/** A located file opened for reading, without following a link, and checked as the handle shows it. */
export type Source = {
  /** The open file; everything after the check reads through it. */
  handle: FileHandle
  /** The path the caller gave first, for errors. */
  image: string
  /** Every path of the call that names this file. */
  named: string[]
  kind: ImageKind
  /** The base name of the real path. */
  name: string
}

/** The bytes a read takes at a time. */
const CHUNK_BYTES = 64 * 1024

/** Read-only, never through a link, and never waiting on a device that has no data. */
const OPEN_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK

/** The failures of opening or looking at the real path again: a link there now, or a thing that is no file. */
const OPEN_FAILURES: FailureReasons = {
  ENOENT: "not_found",
  ELOOP: "not_a_file",
  EISDIR: "not_a_file",
  ENXIO: "not_a_file",
}

/**
 * Opens `item` and refuses it unless it is a file of one to `MAX_IMAGE_BYTES` bytes, still where the check found it,
 * that begins as its kind does.
 */
async function openSource(item: Located): Promise<Source> {
  const image = item.named[0]!
  const handle = await open(item.real, OPEN_FLAGS).catch((error: unknown) => {
    throw fileFailure(error, image, OPEN_FAILURES)
  })
  try {
    const info = await handle.stat({ bigint: true })
    if (!info.isFile()) throw refusal("not_a_file", image)
    if (info.size === 0n) throw refusal("empty", image)
    if (info.size > BigInt(MAX_IMAGE_BYTES)) throw refusal("too_large", image)
    const linked = await lstat(item.real, { bigint: true })
    if (linked.dev !== info.dev || linked.ino !== info.ino) {
      throw refusal("not_a_file", image, "The image was replaced while it was checked; run the call again.")
    }
    const head = Buffer.alloc(SIGNATURE_BYTES)
    const { bytesRead } = await handle.read(head, 0, SIGNATURE_BYTES, 0)
    if (!hasSignature(item.kind, head.subarray(0, bytesRead))) throw refusal("not_an_image", image)
    return { handle, image, named: item.named, kind: item.kind, name: basename(item.real) }
  } catch (error) {
    await handle.close().catch(() => {})
    throw isToolError(error) ? error : fileFailure(error, image, OPEN_FAILURES)
  }
}

/**
 * Finds and checks the files `paths` name (see `locateImages`), opens each, and runs `use` on them; every handle is
 * closed afterwards, whatever `use` does. Nothing is opened when the paths already name too many files or a file that
 * is refused by its name or place.
 */
export async function withSources<T>(
  paths: readonly string[],
  scope: ImageScope,
  use: (sources: Source[]) => Promise<T>,
): Promise<T> {
  const located = await locateImages(paths, scope)
  const sources: Source[] = []
  try {
    for (const item of located) {
      throwIfAborted(scope)
      sources.push(await openSource(item))
    }
    return await use(sources)
  } finally {
    await Promise.allSettled(sources.map((source) => source.handle.close()))
  }
}

/**
 * The bytes of an open image in order, a chunk at a time (the buffer is reused, so a chunk is valid until the next is
 * asked for). Refuses with `too_large` once more than `MAX_IMAGE_BYTES` have come, and with `empty` when none came.
 * Stops between chunks with the abort error when the scope's signal aborts.
 */
export async function* readChunks(source: Source, scope: ImageScope): AsyncGenerator<Buffer> {
  const buffer = Buffer.allocUnsafe(CHUNK_BYTES)
  let total = 0
  for (;;) {
    throwIfAborted(scope)
    const { bytesRead } = await source.handle.read(buffer, 0, CHUNK_BYTES, total).catch(() => {
      throw unreadable(source.image)
    })
    if (bytesRead === 0) break
    total += bytesRead
    if (total > MAX_IMAGE_BYTES) throw refusal("too_large", source.image)
    yield buffer.subarray(0, bytesRead)
  }
  if (total === 0) throw refusal("empty", source.image)
}

/** What reading a whole image gave: its bytes counted and the SHA-256 of them, lowercase hex. */
export type Digest = { bytes: number; sha256: string }

/**
 * Reads the whole image through its handle, handing each chunk to `each` (awaited) when given, and counts and hashes
 * what it read.
 */
export async function digestSource(
  source: Source,
  scope: ImageScope,
  each?: (chunk: Buffer) => Promise<void>,
): Promise<Digest> {
  const hash = createHash("sha256")
  let bytes = 0
  for await (const chunk of readChunks(source, scope)) {
    hash.update(chunk)
    bytes += chunk.length
    await each?.(chunk)
  }
  return { bytes, sha256: hash.digest("hex") }
}
