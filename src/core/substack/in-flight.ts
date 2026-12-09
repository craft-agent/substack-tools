import { canonicalJson } from "../document/canonical"
import type { ToolContext } from "../tool"

/** Starts the resolution of a call, or joins the one of the same call that is still running. */
export type Shared<T> = (args: unknown, ctx: ToolContext, start: () => Promise<T>) => Promise<T>

/**
 * Shares the resolutions of one tool's calls while they run. An entry point resolves the targets and the description
 * of one call at the same time, each with its own copy of the arguments, and each needs a paced read of the account.
 * A resolution is keyed by the call it is for, the canonical JSON of its arguments and its working directory; one
 * that is still running is shared, so the two make one read, and it is removed as soon as it settles, whether it
 * succeeds or fails, so a later resolution of the same call (the entry point's check right before the run) reads
 * again and sees what is true then. The first caller's call and signal serve every caller that joins it.
 */
export function sharedWhileRunning<T>(): Shared<T> {
  const running = new Map<string, Promise<T>>()
  return (args, ctx, start) => {
    const key = canonicalJson({ args, cwd: ctx.cwd })
    const joined = running.get(key)
    if (joined !== undefined) return joined
    const started = start()
    running.set(key, started)
    const forget = (): void => {
      if (running.get(key) === started) running.delete(key)
    }
    started.then(forget, forget)
    return started
  }
}
