import { expect, test } from "bun:test"
import { isToolError } from "./errors"
import { requireRuntime, type ToolRuntime } from "./runtime"

const runtime: ToolRuntime = { envPrefix: "DEMO", cli: "demo", env: {}, now: () => 1 }

test("requireRuntime returns the runtime and the state directory the entry point supplied", () => {
  expect(requireRuntime({ runtime, stateDir: "/state" }, "Reads")).toEqual({ runtime, stateDir: "/state" })
})

test("requireRuntime refuses a missing runtime, a missing state directory and a relative one", () => {
  for (const ctx of [{ stateDir: "/state" }, { runtime }, { runtime, stateDir: "state" }]) {
    try {
      requireRuntime(ctx, "Reads")
    } catch (error) {
      expect(isToolError(error) && error.code).toBe("internal_error")
      expect((error as Error).message).toBe("Reads require a runtime and an absolute state directory.")
      continue
    }
    throw new Error("expected the context to be refused")
  }
})
