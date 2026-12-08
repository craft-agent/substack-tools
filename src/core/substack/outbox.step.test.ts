import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdir, rm } from "node:fs/promises"
import { ToolError } from "../errors"
import type { StepStatus } from "./outbox"
import { DECISIVE, META, STEP, storedLedger, tempOutbox, type TempOutbox } from "./outbox.testing"
import { NOW } from "./pacing.testing"
import { rejected } from "./transport.testing"

let temp: TempOutbox
let time = NOW

beforeEach(async () => {
  time = NOW
  temp = await tempOutbox(() => time)
})
afterEach(() => temp.remove())

describe("a step", () => {
  test("is on disk as sending before send is called", async () => {
    const entry = await temp.outbox.begin(META)
    let seen: unknown
    await entry.step(STEP, DECISIVE, async () => {
      seen = (await storedLedger(entry)).steps
    })
    expect(seen).toEqual([{ step: STEP, decisive: true, at: new Date(NOW).toISOString(), status: "sending" }])
  })

  test("is done and gives send's value when send resolves", async () => {
    const entry = await temp.outbox.begin(META)
    expect(await entry.step(STEP, DECISIVE, async () => 42)).toBe(42)
    expect((await storedLedger(entry)).steps.map((step) => step.status)).toEqual(["done"])
  })

  test("keeps its steps in order, each with the time it was sent and its own end", async () => {
    const entry = await temp.outbox.begin(META)
    await entry.step("upload_image", { decisive: false }, async () => {
      time = NOW + 1000
    })
    await entry
      .step(STEP, DECISIVE, async () => {
        time = NOW + 2000
        throw new ToolError("uncertain", "may have arrived")
      })
      .catch(() => {})
    expect((await storedLedger(entry)).steps).toEqual([
      { step: "upload_image", decisive: false, at: new Date(NOW).toISOString(), status: "done" },
      { step: STEP, decisive: true, at: new Date(NOW + 1000).toISOString(), status: "uncertain" },
    ])
  })

  test("steps run at once all reach the ledger", async () => {
    const entry = await temp.outbox.begin(META)
    await Promise.all(["one", "two", "three"].map((name) => entry.step(name, { decisive: false }, async () => name)))
    expect((await storedLedger(entry)).steps).toEqual([
      expect.objectContaining({ step: "one", status: "done" }),
      expect.objectContaining({ step: "two", status: "done" }),
      expect.objectContaining({ step: "three", status: "done" }),
    ])
  })
})

describe("how a step ends", () => {
  const abort = Object.assign(new Error("aborted"), { name: "AbortError" })
  const endings: [string, Error, StepStatus][] = [
    ["an uncertain ToolError is uncertain", new ToolError("uncertain", "may have arrived"), "uncertain"],
    ["another ToolError is not_done", new ToolError("upstream_error", "refused"), "not_done"],
    ["an AbortError leaves the step sending", abort, "sending"],
    ["a plain Error leaves the step sending", new Error("bug"), "sending"],
  ]

  test.each(endings)("%s, and the same error is rethrown", async (_name, error, status) => {
    const entry = await temp.outbox.begin(META)
    const thrown = await rejected(
      entry.step(STEP, DECISIVE, async () => {
        throw error
      }),
    )
    expect(thrown).toBe(error)
    expect((await storedLedger(entry)).steps.map((step) => step.status)).toEqual([status])
  })

  test("a send that throws before it returns a promise is judged the same", async () => {
    const entry = await temp.outbox.begin(META)
    const error = new ToolError("not_found", "gone")
    const thrown = await rejected(
      entry.step(STEP, DECISIVE, () => {
        throw error
      }),
    )
    expect(thrown).toBe(error)
    expect((await storedLedger(entry)).steps[0]?.status).toBe("not_done")
  })
})

describe("a ledger that cannot be written", () => {
  test("rejects the step before send is called, without naming a path", async () => {
    const entry = await temp.outbox.begin(META)
    await rm(entry.dir, { recursive: true })
    let calls = 0
    const error = await rejected(
      entry.step(STEP, DECISIVE, async () => {
        calls++
      }),
    )
    expect(calls).toBe(0)
    expect(error).toBeInstanceOf(ToolError)
    expect((error as ToolError).code).toBe("internal_error")
    expect((error as ToolError).message).not.toContain(temp.paths.dir)
  })

  test("a step that was not sent is not in the ledger once the directory is back", async () => {
    const entry = await temp.outbox.begin(META)
    await entry.step("first", { decisive: false }, async () => {})
    await rm(entry.dir, { recursive: true })
    await rejected(entry.step("second", DECISIVE, async () => {}))
    await mkdir(entry.dir)
    await entry.step("third", { decisive: false }, async () => {})
    expect((await storedLedger(entry)).steps.map((step) => step.step)).toEqual(["first", "third"])
  })

  test("a failure to record the ending leaves send's result intact", async () => {
    const entry = await temp.outbox.begin(META)
    const value = await entry.step(STEP, DECISIVE, async () => {
      await rm(entry.dir, { recursive: true })
      return "kept"
    })
    expect(value).toBe("kept")
  })

  test("a failure to record the ending leaves send's error intact", async () => {
    const entry = await temp.outbox.begin(META)
    const error = new ToolError("uncertain", "may have arrived")
    const thrown = await rejected(
      entry.step(STEP, DECISIVE, async () => {
        await rm(entry.dir, { recursive: true })
        throw error
      }),
    )
    expect(thrown).toBe(error)
  })
})
