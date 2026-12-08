import { createHash } from "node:crypto"
import type { ImageKind } from "./kinds"
import type { ImageScope } from "./scope"
import { digestSource, withSources } from "./source"

/** One local image as a prompt names it. */
export type ImageSummary = {
  /** Every path of the call that names this file, as the Markdown gave them, in order of first appearance. */
  named: string[]
  /** The file's own name (the base name of its real path). */
  name: string
  kind: ImageKind
  bytes: number
  /** SHA-256 of the file's bytes, lowercase hex. */
  sha256: string
}

/**
 * The images `paths` name, one per file (two paths that resolve to one real file are one image), in order of
 * first appearance, each checked and hashed where it is. Nothing is copied. Throws when any path is refused:
 * one refused file refuses them all.
 */
export async function summarizeImages(paths: readonly string[], scope: ImageScope): Promise<ImageSummary[]> {
  return withSources(paths, scope, async (sources) => {
    const summaries: ImageSummary[] = []
    for (const source of sources) {
      const { bytes, sha256 } = await digestSource(source, scope)
      summaries.push({ named: [...source.named], name: source.name, kind: source.kind, bytes, sha256 })
    }
    return summaries
  })
}

/**
 * One hash over the images' own, in order: lowercase hex SHA-256 of their `sha256` joined by a line break; "" hashes
 * too (no images).
 */
export function imagesDigest(images: readonly Pick<ImageSummary, "sha256">[]): string {
  return createHash("sha256")
    .update(images.map((image) => image.sha256).join("\n"))
    .digest("hex")
}
