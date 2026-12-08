import { homedir } from "node:os"
import { isAbsolute } from "node:path"
import { abortError } from "../exec"
import { requireRuntime } from "../runtime"
import type { ToolContext } from "../tool"

/** The package's own setting that lists the directories images may come from. */
const UPLOAD_DIRS_OPTION = "upload_dirs"

/** What decides which files may be read as images, for one call. */
export type ImageScope = {
  /** The directories images may come from, absolute: `upload_dirs`, or the call's working directory alone. */
  dirs: readonly string[]
  /** Directories no image is ever read from, wherever `dirs` point: the state directory and the tools' install directory. */
  never: readonly string[]
  /** What `~` stands for. */
  home: string
  signal?: AbortSignal
}

/** Throws the usual abort error when the scope's signal has aborted. */
export function throwIfAborted(scope: Pick<ImageScope, "signal">): void {
  if (scope.signal?.aborted) throw abortError(scope.signal)
}

/**
 * The scope of a tool call: `ctx.options.upload_dirs` (already absolute and normalized by the entry point) or
 * `[ctx.cwd]`; `never` is the state directory and `ctx.ownDir` when there is one; `home` is `HOME` of the runtime's
 * environment when absolute, else the user's home directory. `internal_error` when the call has no runtime or state
 * directory.
 */
export function imageScope(ctx: ToolContext): ImageScope {
  const { runtime, stateDir } = requireRuntime(ctx, "Local images")
  const given = ctx.options?.[UPLOAD_DIRS_OPTION]
  const dirs = typeof given === "object" && given.length > 0 ? given : [ctx.cwd]
  const { HOME: home } = runtime.env
  return {
    dirs,
    never: ctx.ownDir === undefined ? [stateDir] : [stateDir, ctx.ownDir],
    home: home !== undefined && isAbsolute(home) ? home : homedir(),
    signal: ctx.signal,
  }
}
