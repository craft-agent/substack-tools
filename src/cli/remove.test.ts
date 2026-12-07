import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, readdir, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tryCallLock } from "../core/substack/call-lock"
import { stateRoot } from "../core/substack/labels"
import { removeTempDirs, tempStateDir } from "../core/substack/pacing.testing"
import { STATE_DIR_FLAG } from "./command-args"
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE } from "./command-io"
import { runCommand, signedInAccount } from "./commands.testing"
import { runRemoveCommand } from "./remove"

afterEach(removeTempDirs)

const MUST_NOT_ASK = async (): Promise<never> => {
  throw new Error("must not prompt")
}

const remove = runCommand.bind(null, runRemoveCommand)

async function labelsIn(stateDir: string): Promise<string[]> {
  return (await readdir(stateRoot(stateDir).accounts)).sort()
}

describe("remove confirmation", () => {
  test("--yes removes only the selected label without asking", async () => {
    const stateDir = await tempStateDir()
    await signedInAccount(stateDir, "work")
    await signedInAccount(stateDir, "other")

    const run = await remove(["--account=work", "--yes", `${STATE_DIR_FLAG}=${stateDir}`], {
      isTTY: false,
      readLine: MUST_NOT_ASK,
    })

    expect(run.code).toBe(EXIT_OK)
    expect(await labelsIn(stateDir)).toEqual(["other"])
    expect(run.stdout).toBe('Removed account "work".\n')
    expect(run.stderr).toBe("")
  })

  test("a terminal confirms by typing the exact label, after being told what goes", async () => {
    const stateDir = await tempStateDir()
    const dir = await signedInAccount(stateDir, "work")
    const prompts: string[] = []

    const run = await remove(["--account", "work", STATE_DIR_FLAG, stateDir], {
      isTTY: true,
      readLine: async (prompt) => {
        prompts.push(prompt)
        return "work"
      },
    })

    expect(run.code).toBe(EXIT_OK)
    expect(prompts).toEqual(['To confirm, type the label "work": '])
    expect(run.stderr).toContain(dir)
    expect(run.stderr).toContain("cookie file")
    expect(await labelsIn(stateDir)).toEqual([])
  })

  test.each(["other", " work ", "", undefined])("the answer %j cancels and keeps the state", async (answer) => {
    const stateDir = await tempStateDir()
    const dir = await signedInAccount(stateDir, "work")

    const run = await remove(["--account", "work", STATE_DIR_FLAG, stateDir], {
      isTTY: true,
      readLine: async () => answer,
    })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stdout).toBe("")
    expect(run.stderr).toContain("Removal cancelled.")
    expect(await readdir(dir)).toContain("cookies")
  })

  test("without a terminal and without --yes it is a usage error and keeps the state", async () => {
    const stateDir = await tempStateDir()
    await signedInAccount(stateDir, "work")

    const run = await remove(["--account", "work", STATE_DIR_FLAG, stateDir], { isTTY: false, readLine: MUST_NOT_ASK })

    expect(run.code).toBe(EXIT_USAGE)
    expect(run.stderr).toBe("substack-tools-cli: Removing an account without a terminal requires --yes.\n")
    expect(await labelsIn(stateDir)).toEqual(["work"])
  })

  test("a label that is not there fails before anything is asked", async () => {
    const stateDir = await tempStateDir()
    await signedInAccount(stateDir, "work")

    const run = await remove(["--account", "gone", STATE_DIR_FLAG, stateDir], { isTTY: true, readLine: MUST_NOT_ASK })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toContain('Substack account "gone" was not found')
    expect(await labelsIn(stateDir)).toEqual(["work"])
  })

  test.each(["before", "during"])("cancelling %s the confirmation keeps the state", async (when) => {
    const stateDir = await tempStateDir()
    await signedInAccount(stateDir, "work")
    const controller = new AbortController()
    if (when === "before") controller.abort()

    const run = await remove(["--account", "work", STATE_DIR_FLAG, stateDir], {
      isTTY: true,
      signal: controller.signal,
      readLine: async () => {
        controller.abort()
        return "work"
      },
    })

    expect(run.code).toBe(EXIT_FAILED)
    expect(run.stderr).toContain("Cancelled.")
    expect(await labelsIn(stateDir)).toEqual(["work"])
  })
})

describe("remove and the environment's cookies", () => {
  test("says the variable still holds cookies and leaves it to the person", async () => {
    const stateDir = await tempStateDir()
    await signedInAccount(stateDir, "work")
    const env = { SUBSTACK_TOOLS_COOKIES_WORK: "substack.sid=madeupsession1234" }

    const run = await remove(["--account", "work", "--yes", STATE_DIR_FLAG, stateDir], { env })

    expect(run.code).toBe(EXIT_OK)
    expect(run.stdout).toBe(
      'Removed account "work". SUBSTACK_TOOLS_COOKIES_WORK still holds cookies, and the account will reappear when it is used with login.\n',
    )
    expect(run.stdout + run.stderr).not.toContain("madeupsession1234")
    expect(env.SUBSTACK_TOOLS_COOKIES_WORK).toBe("substack.sid=madeupsession1234")
  })

  test("says nothing of a variable that is blank or belongs to another label", async () => {
    const stateDir = await tempStateDir()
    await signedInAccount(stateDir, "work")
    const env = { SUBSTACK_TOOLS_COOKIES_WORK: "  ", SUBSTACK_TOOLS_COOKIES_OTHER: "substack.sid=madeupsession1234" }

    const run = await remove(["--account", "work", "--yes", STATE_DIR_FLAG, stateDir], { env })

    expect(run.stdout).toBe('Removed account "work".\n')
  })
})

describe("remove refusals", () => {
  test("a call that holds the lock stops it and leaves the directory", async () => {
    const stateDir = await tempStateDir()
    const dir = await signedInAccount(stateDir, "work")
    const release = tryCallLock(join(dir, "call.lock"))!
    try {
      const run = await remove(["--account", "work", "--yes", STATE_DIR_FLAG, stateDir])

      expect(run.code).toBe(EXIT_FAILED)
      expect(run.stdout).toBe("")
      expect(run.stderr).toContain("A call for this account is still running")
      expect(await readdir(dir)).toContain("cookies")
    } finally {
      release()
    }
    expect(await labelsIn(stateDir)).toEqual(["work"])
  })

  test("a label directory that is a symlink is refused and its target is left alone", async () => {
    const stateDir = await tempStateDir()
    await signedInAccount(stateDir, "other")
    const target = join(await tempStateDir(), "target")
    await mkdir(target)
    await writeFile(join(target, "keep"), "x")
    await symlink(target, join(stateRoot(stateDir).accounts, "work"))

    const run = await remove(["--account", "work", "--yes", STATE_DIR_FLAG, stateDir])

    expect(run.code).toBe(EXIT_FAILED)
    expect(await readdir(target)).toEqual(["keep"])
    expect(await labelsIn(stateDir)).toEqual(["other", "work"])
  })

  test.each(
    [
      [],
      ["--yes"],
      ["--account"],
      ["--account="],
      ["--account", "Bad"],
      ["--account", "work", "--yes=true"],
      ["--account", "work", "--nope"],
      ["--account", "work", "extra"],
    ].map((args): [string[]] => [args]),
  )("invalid arguments %j are a usage error with no effect", async (argv) => {
    const stateDir = await tempStateDir()
    await signedInAccount(stateDir, "work")

    const run = await remove([...argv, `${STATE_DIR_FLAG}=${stateDir}`], { isTTY: true, readLine: MUST_NOT_ASK })

    expect(run.code).toBe(EXIT_USAGE)
    expect(run.stdout).toBe("")
    expect(await labelsIn(stateDir)).toEqual(["work"])
  })
})
