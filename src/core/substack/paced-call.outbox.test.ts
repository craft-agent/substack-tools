import { afterEach, describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { dirname } from "node:path"
import { ToolError } from "../errors"
import { readUnsettledWrites } from "./outbox-read"
import { DECISIVE, META, STEP } from "./outbox.testing"
import { cleanUpPaced, pacedFixture, WRITE_URL } from "./paced-call.testing"

afterEach(cleanUpPaced)

describe("the outbox pacedCall hands to run", () => {
  test("keeps the ledger of a write under the label's outbox", async () => {
    const fixture = await pacedFixture()
    let dir = ""
    await fixture.run(
      async (client, outbox) => {
        const entry = await outbox.begin(META)
        dir = entry.dir
        await entry.step(STEP, DECISIVE, () => client.send("POST", WRITE_URL, { a: 1 }))
        expect(await readdir(fixture.paths.outbox)).toEqual([entry.dir.slice(-32)])
        await entry.close()
      },
      { kind: "write" },
    )
    expect(dirname(dir)).toBe(fixture.paths.outbox)
    expect(await readdir(fixture.paths.outbox)).toEqual([])
  })

  test("leaves a write whose outcome is unknown for the account read", async () => {
    const fixture = await pacedFixture()
    const failure = new ToolError("uncertain", "may have arrived")
    const call = fixture.run(
      async (_client, outbox) => {
        const entry = await outbox.begin({ ...META, draft: 5 })
        try {
          await entry.step(STEP, DECISIVE, () => Promise.reject(failure))
        } finally {
          await entry.close()
        }
      },
      { kind: "write" },
    )
    await expect(call).rejects.toBe(failure)
    const { writes } = await readUnsettledWrites(fixture.paths, fixture.clock.now())
    expect(writes).toMatchObject([{ tool: META.tool, draft: 5, step: STEP, status: "uncertain" }])
  })

  test("is not opened by a call that only reads", async () => {
    const fixture = await pacedFixture()
    await fixture.read()
    await expect(readdir(fixture.paths.outbox)).rejects.toMatchObject({ code: "ENOENT" })
  })
})
