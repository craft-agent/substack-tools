import { open, readFile, rm, type FileHandle } from "node:fs/promises"
import { join } from "node:path"
import { ToolError } from "../errors"
import { hasSignature, IMAGE_FORMATS } from "./kinds"
import { refusal } from "./refusal"
import { throwIfAborted, type ImageScope } from "./scope"
import { pixelSize } from "./size"
import { digestSource, withSources, type Digest, type Source } from "./source"
import type { ImageSummary } from "./summarize"

/** An image copied into a write's directory, checked as the copy. */
export type StagedImage = ImageSummary & {
  /** The copy's path, inside the directory given to `stageImages`. */
  copy: string
  /** `image/jpeg`, `image/png`, `image/gif` or `image/webp`. */
  mime: string
  /** The image's size in pixels, read from the copy's bytes. */
  width: number
  height: number
}

/** Mode of a copy: owner read/write only. */
const COPY_MODE = 0o600

/** The width of a copy's number in its name: `00.png`, `01.jpg`, … */
const COPY_NUMBER_DIGITS = 2

/** A copy that could not be made or read back is the tool's own failure, and names no path. */
function copyFailure(cause: unknown): ToolError {
  return new ToolError("internal_error", "An image could not be copied into the write's directory.", { cause })
}

async function writeAll(handle: FileHandle, chunk: Buffer): Promise<void> {
  let written = 0
  while (written < chunk.length) {
    const { bytesWritten } = await handle.write(chunk, written, chunk.length - written).catch((error: unknown) => {
      throw copyFailure(error)
    })
    written += bytesWritten
  }
}

/** Copies `source` into a new file `copy` (exclusively created, mode 600), counting and hashing what is copied. */
async function copyInto(copy: string, source: Source, scope: ImageScope, created: string[]): Promise<Digest> {
  const out = await open(copy, "wx", COPY_MODE).catch((error: unknown) => {
    throw copyFailure(error)
  })
  created.push(copy)
  try {
    // The mode given to open is masked by the umask; chmod sets it exactly.
    await out.chmod(COPY_MODE).catch((error: unknown) => {
      throw copyFailure(error)
    })
    const digest = await digestSource(source, scope, (chunk) => writeAll(out, chunk))
    await out.close().catch((error: unknown) => {
      throw copyFailure(error)
    })
    return digest
  } catch (error) {
    await out.close().catch(() => {})
    throw error
  }
}

async function stageOne(
  source: Source,
  index: number,
  dir: string,
  scope: ImageScope,
  created: string[],
): Promise<StagedImage> {
  const format = IMAGE_FORMATS[source.kind]
  const copy = join(dir, `${String(index).padStart(COPY_NUMBER_DIGITS, "0")}.${format.extension}`)
  const { bytes, sha256 } = await copyInto(copy, source, scope, created)

  const data = await readFile(copy).catch((error: unknown) => {
    throw copyFailure(error)
  })
  if (data.length !== bytes) throw copyFailure(new Error("The copy is not the size that was read."))
  const size = hasSignature(source.kind, data) ? pixelSize(source.kind, data) : undefined
  if (size === undefined) throw refusal("not_an_image", source.image)
  return {
    named: [...source.named],
    name: source.name,
    kind: source.kind,
    bytes,
    sha256,
    copy,
    mime: format.mime,
    ...size,
  }
}

/**
 * Finds the images as `summarizeImages` does, then copies each once into `dir` (an existing private directory,
 * a write's `WriteEntry.dir`) and checks the copy. `bytes` and `sha256` are the copy's. On any failure the
 * copies already made are removed and the error is thrown.
 */
export async function stageImages(paths: readonly string[], scope: ImageScope, dir: string): Promise<StagedImage[]> {
  return withSources(paths, scope, async (sources) => {
    const created: string[] = []
    const staged: StagedImage[] = []
    try {
      for (const [index, source] of sources.entries()) {
        throwIfAborted(scope)
        staged.push(await stageOne(source, index, dir, scope, created))
      }
      return staged
    } catch (error) {
      await Promise.all(created.map((copy) => rm(copy, { force: true }).catch(() => {})))
      throw error
    }
  })
}
