import { chmod, readdir, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { ToolRuntime } from "../runtime"
import { cookiesFrom } from "../substack/cookies"
import { ensureLabelDir, type LabelPaths } from "../substack/labels"
import { NOW, tempStateDir } from "../substack/pacing.testing"
import { EMPTY_PACING_STATE, writePacingState, type PacingState } from "../substack/pacing-state"
import { invoke, type ToolContext, type ToolOptions } from "../tool"
import { substackAccountRead } from "./read"

/** Fixtures the account read tests share: a state directory in a fresh temporary directory, an injected clock and an environment of its own. */

export { NOW, MINUTE_MS, ago, iso, removeTempDirs } from "../substack/pacing.testing"

/** Another session's fingerprint. */
export { OTHER_FINGERPRINT } from "../substack/paced-call.testing"

/** The command line the runtime names; its apostrophe shows what quoting does. */
export const CLI = "/opt/substack's cli"

/** The package's own variable prefix. */
export const ENV_PREFIX = "SUBSTACK_TOOLS"

/** Made-up cookies of a session. */
export const SID = "fake-sid-0123456789abcdef"
export const LLI = "fake-lli-fedcba9876543210"
export const COOKIES = `substack.sid=${SID}; substack.lli=${LLI}`

/** The fingerprint of `COOKIES`, as the client makes it. */
export const FINGERPRINT = cookiesFrom(COOKIES, "file").fingerprint

/** What a label's files hold: the cookie file's text (none leaves it out), its mode and what pacing remembers. */
type LabelFiles = { cookies?: string; mode?: number; pacing?: Partial<PacingState> }

/** Every path under `dir` with its size and modification time, to tell whether a call changed anything. */
export async function snapshot(dir: string): Promise<string[]> {
  const entries = (await readdir(dir, { recursive: true })).sort()
  return Promise.all(
    entries.map(async (entry) => {
      const { size, mtimeMs } = await stat(join(dir, entry))
      return `${entry} ${size} ${mtimeMs}`
    }),
  )
}

/** A state directory with a clock and the tool's context over it. */
export async function fixture(options?: ToolOptions) {
  const stateDir = await tempStateDir()
  const env: Record<string, string | undefined> = {}
  const runtime: ToolRuntime = { envPrefix: ENV_PREFIX, cli: CLI, env, now: () => NOW }
  const ctx: ToolContext = { cwd: stateDir, stateDir, options, runtime }
  return {
    stateDir,
    env,
    ctx,
    /** Makes the label's directory, with the cookie file and the pacing file it is given. */
    async label(label: string, files: LabelFiles = {}): Promise<LabelPaths> {
      const paths = await ensureLabelDir(stateDir, label)
      if (files.cookies !== undefined) {
        await writeFile(paths.cookies, files.cookies)
        await chmod(paths.cookies, files.mode ?? 0o600)
      }
      if (files.pacing) await writePacingState(paths, { ...EMPTY_PACING_STATE, ...files.pacing })
      return paths
    },
    read: (args: unknown = {}) => invoke(substackAccountRead, args, ctx),
  }
}

/** A label `default` with usable cookies in a file: the state of an account that can read. */
export async function readyFixture(options?: ToolOptions) {
  const h = await fixture(options)
  const paths = await h.label("default", { cookies: COOKIES })
  return { ...h, paths }
}
