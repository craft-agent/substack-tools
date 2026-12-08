import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { fakeCall } from "./call.testing"
import { PROFILE_URL } from "./client"
import { toolError } from "./client.testing"
import { listOutbox, META, STEP, storedLedger, tempOutbox } from "./outbox.testing"
import { ownCall } from "./own-publication.testing"

describe("fakeCall", () => {
  test("refuses a write when it is given no way to play one", async () => {
    const call = fakeCall(() => ({}))
    await expect(call({ kind: "read" }, (client) => client.send("POST", "https://substack.com/a", {}))).rejects.toThrow(
      "A read must not use this part of the client.",
    )
    await expect(call({ kind: "read" }, (client) => client.sendForm("https://substack.com/a", {}))).rejects.toThrow(
      "A read must not use this part of the client.",
    )
    expect(call.writes).toEqual([])
  })

  test("with no write it still reports that it did not write", async () => {
    const call = fakeCall(() => ({ n: 1 }))
    const { result } = await call({ kind: "read" }, async (client) => {
      await client.get("https://substack.com/a")
      return client.report()
    })
    expect(result).toEqual({ contacted: true, wrote: false })
    expect(call.requests).toEqual(["https://substack.com/a"])
  })

  test("records send and sendForm in order and answers with what write returns", async () => {
    const call = fakeCall(() => ({}), "work", { write: (request) => ({ method: request.method }) })
    const { account, result } = await call({ kind: "write" }, async (client) => {
      const json = await client.send("PUT", "https://substack.com/a", { a: 1 })
      const bare = await client.send("DELETE", new URL("https://substack.com/b"))
      const form = await client.sendForm("https://substack.com/c", { image: "x" })
      return { json, bare, form, report: client.report() }
    })
    expect(account).toBe("work")
    expect(result).toEqual({
      json: { method: "PUT" },
      bare: { method: "DELETE" },
      form: { method: "POST" },
      report: { contacted: true, wrote: true },
    })
    expect(call.writes).toEqual([
      { method: "PUT", url: new URL("https://substack.com/a"), json: { a: 1 } },
      { method: "DELETE", url: new URL("https://substack.com/b") },
      { method: "POST", url: new URL("https://substack.com/c"), form: { image: "x" } },
    ])
    expect(call.writes[1]).not.toHaveProperty("json")
  })

  test("a write that throws a ToolError is recorded, and the error is what the call fails with", async () => {
    const refused = new ToolError("upstream_error", "refused")
    const call = fakeCall(() => ({}), undefined, {
      write: () => {
        throw refused
      },
    })
    const error = await toolError(
      call({ kind: "write" }, (client) => client.send("POST", "https://substack.com/a", {})),
    )
    expect(error).toBe(refused)
    expect(call.writes).toHaveLength(1)
  })
})

describe("the outbox of a fake call", () => {
  test("refuses begin when it is given none, as a read must not open it", async () => {
    const call = fakeCall(() => ({}))
    await expect(call({ kind: "read" }, (_client, outbox) => outbox.begin(META))).rejects.toThrow(
      "A read must not open the outbox.",
    )
  })

  test("is the one it is given, so a step is recorded in a real ledger", async () => {
    const temp = await tempOutbox()
    try {
      const call = fakeCall(() => ({}), "default", { outbox: temp.outbox, write: () => ({ ok: true }) })
      await call({ kind: "write" }, async (client, outbox) => {
        const entry = await outbox.begin(META)
        await entry.step(STEP, { decisive: true }, () => client.send("POST", "https://substack.com/a", {}))
        expect((await storedLedger(entry)).steps).toMatchObject([{ step: STEP, status: "done" }])
        await entry.close()
      })
      expect(call.writes).toHaveLength(1)
      expect(await listOutbox(temp.paths)).toEqual([])
    } finally {
      await temp.remove()
    }
  })

  test("ownCall passes it on", async () => {
    const temp = await tempOutbox()
    try {
      const call = ownCall(() => ({}), undefined, undefined, { outbox: temp.outbox })
      const entry = await call({ kind: "write" }, (_client, outbox) => outbox.begin(META))
      expect(entry.result.dir.startsWith(temp.paths.outbox)).toBe(true)
    } finally {
      await temp.remove()
    }
  })
})

describe("ownCall", () => {
  test("passes a write through, and still answers the profile and the reads", async () => {
    const call = ownCall(() => ({ read: true }), undefined, "work", { write: (request) => ({ got: request.form }) })
    const { account, result } = await call({ kind: "write" }, async (client) => ({
      profile: await client.profile(),
      read: await client.get("https://substack.com/a"),
      write: await client.sendForm("https://substack.com/b", { k: "v" }),
    }))
    expect(account).toBe("work")
    expect(result).toMatchObject({ profile: { id: 7 }, read: { read: true }, write: { got: { k: "v" } } })
    expect(call.requests).toEqual([PROFILE_URL, "https://substack.com/a"])
    expect(call.writes).toHaveLength(1)
  })

  test("without a write it refuses one, as before", async () => {
    const call = ownCall(() => ({}))
    await expect(call({ kind: "read" }, (client) => client.send("POST", "https://substack.com/a"))).rejects.toThrow()
  })
})
