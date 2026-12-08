import { mkdir, mkdtemp, readdir, realpath, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { ImageScope } from "./scope"

/** A temporary tree: an allowed directory, one outside it, a state directory and a home, all by real path. */
export type ImageTree = {
  root: string
  allowed: string
  outside: string
  state: string
  home: string
  /** A scope that allows `allowed` alone, never reads `state`, and has `home` as the home directory; `parts` replace any field. */
  scope(parts?: Partial<ImageScope>): ImageScope
  /** Writes `bytes` to `rel` under `dir` (making the folders) and gives the file's path. */
  put(dir: string, rel: string, bytes: Buffer | string): Promise<string>
  /** Every path under the root with its size, to tell whether anything was created. */
  snapshot(): Promise<string[]>
  remove(): Promise<void>
}

/** A fresh `ImageTree` under the temporary directory. */
export async function imageTree(): Promise<ImageTree> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "substack-images-")))
  const places = {
    allowed: join(root, "allowed"),
    outside: join(root, "outside"),
    state: join(root, "state"),
    home: join(root, "home"),
  }
  await Promise.all(Object.values(places).map((dir) => mkdir(dir)))
  return {
    root,
    ...places,
    scope: (parts = {}) => ({ dirs: [places.allowed], never: [places.state], home: places.home, ...parts }),
    async put(dir, rel, bytes) {
      const path = join(dir, rel)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, bytes)
      return path
    },
    async snapshot() {
      const entries = (await readdir(root, { recursive: true })).sort()
      return Promise.all(entries.map(async (entry) => `${entry} ${(await stat(join(root, entry))).size}`))
    },
    remove: () => rm(root, { recursive: true, force: true }),
  }
}
