import { realpath } from "node:fs/promises"
import { isAbsolute, join } from "node:path"
import { isWithin } from "../paths"
import { kindOfName, type ImageKind } from "./kinds"
import { MAX_IMAGES } from "./limits"
import { fileFailure, refusal, type FailureReasons } from "./refusal"
import { throwIfAborted, type ImageScope } from "./scope"
import { isSensitive } from "./sensitive"

/** A file the paths of a call name, found by its real path and judged by its name and place, not yet opened. */
export type Located = {
  /** Every path of the call that names this file, as given, in order of first appearance. */
  named: string[]
  /** The file's real path. */
  real: string
  /** The kind its extension names. */
  kind: ImageKind
}

/** A path that starts with this is under the home directory. */
const HOME_PREFIX = "~/"

/** The failures of resolving a path that mean there is no such file. */
const RESOLVE_FAILURES: FailureReasons = {
  ENOENT: "not_found",
  ENOTDIR: "not_found",
  ELOOP: "not_found",
  ENAMETOOLONG: "not_found",
}

/**
 * The path a caller named as an absolute one: `~/` stands for `home`; anything but an absolute path, or a path with a
 * NUL, is refused.
 */
function absolutePath(path: string, home: string): string {
  if (path.includes("\0")) throw refusal("not_a_local_path", path)
  if (path.startsWith(HOME_PREFIX)) return join(home, path.slice(HOME_PREFIX.length))
  if (isAbsolute(path)) return path
  throw refusal("not_a_local_path", path)
}

async function isInsideAny(real: string, roots: readonly string[]): Promise<boolean> {
  for (const root of roots) {
    if (await isWithin(real, root)) return true
  }
  return false
}

/** Refuses a real path outside every directory of `scope.dirs` (the ones that exist) or inside one of `scope.never`. */
async function checkPlace(real: string, image: string, scope: ImageScope): Promise<void> {
  if (!(await isInsideAny(real, scope.dirs)) || (await isInsideAny(real, scope.never))) {
    throw refusal("outside_upload_dirs", image)
  }
}

/**
 * Finds the files `paths` name, one entry per real file, in order of first appearance. Each path is judged in this
 * order: it is local, it exists, its real path is inside `scope.dirs` and not inside `scope.never`, no folder or name of
 * the real path marks it as sensitive, and the extension names an image. No file is opened. Refuses with `too_many`
 * as soon as a path names more than `MAX_IMAGES` distinct files, so nothing past them is looked at.
 */
export async function locateImages(paths: readonly string[], scope: ImageScope): Promise<Located[]> {
  const found = new Map<string, Located>()
  for (const path of paths) {
    throwIfAborted(scope)
    const real = await realpath(absolutePath(path, scope.home)).catch((error: unknown) => {
      throw fileFailure(error, path, RESOLVE_FAILURES)
    })
    await checkPlace(real, path, scope)
    if (isSensitive(real)) throw refusal("sensitive", path)
    const kind = kindOfName(real)
    if (kind === undefined) throw refusal("not_an_image_name", path)

    const known = found.get(real)
    if (known !== undefined) {
      if (!known.named.includes(path)) known.named.push(path)
    } else if (found.size === MAX_IMAGES) {
      throw refusal("too_many", path)
    } else {
      found.set(real, { named: [path], real, kind })
    }
  }
  return [...found.values()]
}
