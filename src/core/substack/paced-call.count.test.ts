import { afterEach, describe, expect, test } from "bun:test"
import { READ_CALL_TIMEOUT_MS } from "./client"
import { CLOCK_START, toolError } from "./client.testing"
import { cleanUpPaced, pacedFixture, READ_URL, WRITE_URL, ANSWER } from "./paced-call.testing"
import { WRITE_CALL_TIMEOUT_MS } from "./paced-call"
import { refusingConnect, rejected } from "./transport.testing"

afterEach(cleanUpPaced)

/** What a hung request is given of the call's time, so that it times out in real time quickly. */
const LEFT_FOR_REQUEST_MS = 50

/** How long into the call an abort comes, in real time. */
const ABORT_AFTER_MS = 50

describe("pacedCall counts a call only when Substack may have been contacted", () => {
  test("a call that fails before anything is sent is not counted", async () => {
    const fixture = await pacedFixture()
    const error = await toolError(fixture.run((client) => client.get("https://127.0.0.1/api")))
    expect(error).toMatchObject({ code: "invalid_argument", details: { reason: "address" } })
    expect(fixture.server.requests).toEqual([])
    await expect(fixture.pacingText()).rejects.toThrow()
  })

  test("a connection that is refused is not counted", async () => {
    const fixture = await pacedFixture()
    const error = await toolError(fixture.read({ connect: await refusingConnect() }))
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "unreachable" } })
    await expect(fixture.pacingText()).rejects.toThrow()
  })

  test("a timeout is counted: the request may have arrived", async () => {
    const fixture = await pacedFixture()
    fixture.respond(() => ({ hang: true }))
    const error = await toolError(
      fixture.run((client) => {
        fixture.clock.advance(READ_CALL_TIMEOUT_MS - LEFT_FOR_REQUEST_MS)
        return client.get(READ_URL)
      }),
    )
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "timeout" } })
    expect((await fixture.state()).reads).toEqual([fixture.clock.now()])
  })

  test("a reply of 500 is counted", async () => {
    const fixture = await pacedFixture()
    fixture.respond(() => ({ status: 500 }))
    expect((await toolError(fixture.read())).code).toBe("upstream_error")
    expect((await fixture.state()).reads).toEqual([CLOCK_START])
  })

  test("a call whose own code throws after a request is counted, and its error is the one thrown", async () => {
    const fixture = await pacedFixture()
    const boom = new Error("boom")
    const error = await rejected(
      fixture.run(async (client) => {
        await client.get(READ_URL)
        throw boom
      }),
    )
    expect(error).toBe(boom)
    expect((await fixture.state()).reads).toEqual([CLOCK_START])
  })

  test("a write is counted as a write and not as a read", async () => {
    const fixture = await pacedFixture()
    await fixture.write()
    expect(fixture.server.requests[0]).toMatchObject({ method: "POST", url: new URL(WRITE_URL).pathname })
    expect(await fixture.state()).toMatchObject({ reads: [], writes: [CLOCK_START] })
  })

  test("an abort while a request hangs is counted, and rejects with the abort", async () => {
    const fixture = await pacedFixture()
    fixture.respond(() => ({ hang: true }))
    const controller = new AbortController()
    setTimeout(() => controller.abort(), ABORT_AFTER_MS)
    const error = await rejected(fixture.read({ signal: controller.signal }))
    expect((error as Error).name).toBe("AbortError")
    expect((await fixture.state()).reads).toEqual([CLOCK_START])
  })
})

describe("pacedCall's time limit", () => {
  test("a read has one minute, counted from the start of the call", async () => {
    const fixture = await pacedFixture()
    const error = await toolError(
      fixture.run((client) => {
        fixture.clock.advance(READ_CALL_TIMEOUT_MS)
        return client.get(READ_URL)
      }),
    )
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "timeout" } })
    expect(fixture.server.requests).toEqual([])
  })

  test("a write has longer than a read", async () => {
    const fixture = await pacedFixture()
    const answer = await fixture.run(
      (client) => {
        fixture.clock.advance(WRITE_CALL_TIMEOUT_MS - 1000)
        return client.send("POST", WRITE_URL, {})
      },
      { kind: "write" },
    )
    expect(answer).toEqual(ANSWER)
    expect(WRITE_CALL_TIMEOUT_MS).toBeGreaterThan(READ_CALL_TIMEOUT_MS)
  })

  test("a call that makes no request through its client counts nothing and returns its result", async () => {
    const fixture = await pacedFixture()
    expect(await fixture.run(async () => "nothing sent")).toBe("nothing sent")
    await expect(fixture.pacingText()).rejects.toThrow()
  })
})
