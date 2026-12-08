import { describe, expect, test } from "bun:test"
import { homedir } from "node:os"
import { toolError } from "../substack/client.testing"
import type { ToolContext } from "../tool"
import { imageScope } from "./scope"

const RUNTIME = { envPrefix: "DEMO", cli: "demo", env: { HOME: "/home/ann" }, now: () => 0 }

const ctx = (parts: Partial<ToolContext> = {}): ToolContext => ({
  cwd: "/work/tree",
  stateDir: "/state/demo",
  runtime: RUNTIME,
  ...parts,
})

describe("imageScope", () => {
  test("takes upload_dirs, the state directory, the install directory and HOME", () => {
    const signal = new AbortController().signal
    const scope = imageScope(ctx({ options: { upload_dirs: ["/pics", "/more/pics"] }, ownDir: "/opt/demo", signal }))
    expect(scope).toEqual({
      dirs: ["/pics", "/more/pics"],
      never: ["/state/demo", "/opt/demo"],
      home: "/home/ann",
      signal,
    })
  })

  test("without upload_dirs the call's working directory is the only one", () => {
    expect(imageScope(ctx()).dirs).toEqual(["/work/tree"])
    expect(imageScope(ctx({ options: { upload_dirs: [] } })).dirs).toEqual(["/work/tree"])
    expect(imageScope(ctx({ options: { upload_dirs: "/pics" } })).dirs).toEqual(["/work/tree"])
  })

  test("never has the state directory alone when there is no install directory", () => {
    expect(imageScope(ctx()).never).toEqual(["/state/demo"])
  })

  test("a HOME that is not absolute, or is missing, gives the user's home directory", () => {
    for (const env of [{ HOME: "home/ann" }, { HOME: "" }, {}]) {
      expect(imageScope(ctx({ runtime: { ...RUNTIME, env } })).home).toBe(homedir())
    }
  })

  test("a call without a runtime or a state directory is the tool's bug", async () => {
    for (const bare of [{ cwd: "/work" }, { cwd: "/work", stateDir: "/state" }, { cwd: "/work", runtime: RUNTIME }]) {
      const error = await toolError(Promise.resolve().then(() => imageScope(bare)))
      expect(error.code).toBe("internal_error")
    }
  })
})
