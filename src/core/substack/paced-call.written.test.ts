import { afterEach, describe, expect, test } from "bun:test"
import { CLOCK_START, toolError } from "./client.testing"
import { cleanUpPaced, pacedFixture, READ_URL, WRITE_URL } from "./paced-call.testing"

afterEach(cleanUpPaced)

/** Where a write call's change never leaves: not Substack's. */
const OTHER_HOST_URL = "https://example.com/api/v1/things"

describe("pacedCall counts a write call by what it sent", () => {
  test("a write call that only reads is counted as a read", async () => {
    const fixture = await pacedFixture()
    await fixture.run((client) => client.get(READ_URL), { kind: "write" })
    expect(await fixture.state()).toMatchObject({ reads: [CLOCK_START], writes: [] })
  })

  test("a send that succeeded is counted as a write", async () => {
    const fixture = await pacedFixture()
    await fixture.write()
    expect(await fixture.state()).toMatchObject({ reads: [], writes: [CLOCK_START] })
  })

  test("a form that succeeded is counted as a write", async () => {
    const fixture = await pacedFixture()
    await fixture.run((client) => client.sendForm(WRITE_URL, { a: "1" }), { kind: "write" })
    expect(await fixture.state()).toMatchObject({ reads: [], writes: [CLOCK_START] })
  })

  test("a send that failed as uncertain is counted as a write", async () => {
    const fixture = await pacedFixture()
    fixture.respond(() => ({ status: 500 }))
    expect((await toolError(fixture.write())).code).toBe("uncertain")
    expect(await fixture.state()).toMatchObject({ reads: [], writes: [CLOCK_START] })
  })

  test("a send that Substack refused with a 400 is counted as a write", async () => {
    const fixture = await pacedFixture()
    fixture.respond(() => ({ status: 400 }))
    expect((await toolError(fixture.write())).code).toBe("upstream_error")
    expect(await fixture.state()).toMatchObject({ reads: [], writes: [CLOCK_START] })
  })

  test("a read that is followed by a send that never left is counted as a read", async () => {
    const fixture = await pacedFixture()
    const error = await toolError(
      fixture.run(
        async (client) => {
          await client.get(READ_URL)
          return client.send("POST", OTHER_HOST_URL, { a: 1 })
        },
        { kind: "write" },
      ),
    )
    expect(error).toMatchObject({ code: "invalid_argument", details: { reason: "not_substack" } })
    expect(fixture.server.requests).toHaveLength(1)
    expect(await fixture.state()).toMatchObject({ reads: [CLOCK_START], writes: [] })
  })

  test("a send that never left, with nothing before it, is not counted at all", async () => {
    const fixture = await pacedFixture()
    await toolError(fixture.run((client) => client.send("POST", OTHER_HOST_URL, {}), { kind: "write" }))
    await expect(fixture.pacingText()).rejects.toThrow()
  })
})
