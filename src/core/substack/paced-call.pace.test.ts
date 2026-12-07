import { afterEach, describe, expect, test } from "bun:test"
import type { ErrorCode } from "../errors"
import { READ_CALL_TIMEOUT_MS } from "./client"
import { CLOCK_START, FAKE_COOKIE_HEADER, toolError } from "./client.testing"
import { DAY_MS, HOUR_MS, paceSettings } from "./pacing"
import type { PacingState } from "./pacing-state"
import { ANSWER, FINGERPRINT, OTHER_FINGERPRINT, READ_URL, cleanUpPaced, pacedFixture } from "./paced-call.testing"
import { MINUTE_MS, iso } from "./pacing.testing"
import { rejected } from "./transport.testing"

afterEach(cleanUpPaced)

const GAP_MS = paceSettings().gapMs

describe("pacedCall's gap", () => {
  test("a first read runs without sleeping and is counted", async () => {
    const fixture = await pacedFixture()
    expect(await fixture.read()).toEqual(ANSWER)
    expect(fixture.sleeps).toEqual([])
    expect(fixture.server.requests).toHaveLength(1)
    expect(fixture.server.requests[0]).toMatchObject({
      url: new URL(READ_URL).pathname,
      headers: { cookie: FAKE_COOKIE_HEADER },
    })
    expect(await fixture.state()).toEqual({ reads: [CLOCK_START], writes: [], refused: null, rate_limited_until: null })
  })

  test("a second read sleeps exactly the remaining gap", async () => {
    const fixture = await pacedFixture()
    await fixture.read()
    fixture.clock.advance(GAP_MS - 1200)
    await fixture.read()
    expect(fixture.sleeps).toEqual([1200])
    expect((await fixture.state()).reads).toEqual([CLOCK_START, CLOCK_START + GAP_MS])
  })

  test("a read after the gap does not sleep", async () => {
    const fixture = await pacedFixture()
    await fixture.read()
    fixture.clock.advance(GAP_MS)
    await fixture.read()
    expect(fixture.sleeps).toEqual([])
  })

  test("the gap counts a preceding write", async () => {
    const fixture = await pacedFixture()
    await fixture.write()
    await fixture.read()
    expect(fixture.sleeps).toEqual([GAP_MS])
    expect(await fixture.state()).toMatchObject({ reads: [CLOCK_START + GAP_MS], writes: [CLOCK_START] })
  })

  test("the call's deadline starts after the sleep", async () => {
    const fixture = await pacedFixture()
    await fixture.read()
    // Counted from before the gap, this would leave the client 1 s less than the time the call takes.
    const answer = await fixture.run(async (client) => {
      fixture.clock.advance(READ_CALL_TIMEOUT_MS - 1000)
      return client.get(READ_URL)
    })
    expect(fixture.sleeps).toEqual([GAP_MS])
    expect(answer).toEqual(ANSWER)
  })

  test("an abort while waiting out the gap rejects with it, records nothing and sends nothing", async () => {
    const fixture = await pacedFixture()
    await fixture.read()
    const before = await fixture.pacingText()
    const abort = Object.assign(new Error("aborted"), { name: "AbortError" })

    expect(await rejected(fixture.read({ sleep: () => Promise.reject(abort) }))).toBe(abort)
    expect(fixture.server.requests).toHaveLength(1)
    expect(await fixture.pacingText()).toBe(before)
  })

  test("an abort that an injected sleep ignores still stops the call", async () => {
    const fixture = await pacedFixture()
    await fixture.read()
    const before = await fixture.pacingText()
    const controller = new AbortController()

    const error = await rejected(fixture.read({ signal: controller.signal, sleep: async () => controller.abort() }))
    expect((error as Error).name).toBe("AbortError")
    expect(fixture.server.requests).toHaveLength(1)
    expect(await fixture.pacingText()).toBe(before)
  })
})

describe("pacedCall's refusals", () => {
  const CAPS = { ...paceSettings(), readsPerHour: 2, readsPerDay: 3, writesPerDay: 1 }
  const refused = { fingerprint: FINGERPRINT, error: "suspended", at: iso(CLOCK_START - MINUTE_MS) }

  const READS_AT_HOUR_CAP = [CLOCK_START - 30 * MINUTE_MS, CLOCK_START - 10 * MINUTE_MS]

  const CASES: readonly {
    name: string
    kind: "read" | "write"
    state: Partial<PacingState>
    code: ErrorCode
    reason: string
  }[] = [
    {
      name: "the same cookies Substack refused",
      kind: "read",
      state: { refused },
      code: "unauthenticated",
      reason: "refused",
    },
    {
      name: "a running rate limit",
      kind: "read",
      state: { rate_limited_until: iso(CLOCK_START + 10 * MINUTE_MS) },
      code: "rate_limited",
      reason: "substack",
    },
    {
      name: "the hour's cap",
      kind: "read",
      state: { reads: READS_AT_HOUR_CAP },
      code: "rate_limited",
      reason: "reads_per_hour",
    },
    {
      name: "the day's cap",
      kind: "read",
      state: { reads: [CLOCK_START - 5 * HOUR_MS, CLOCK_START - 4 * HOUR_MS, CLOCK_START - 3 * HOUR_MS] },
      code: "rate_limited",
      reason: "reads_per_day",
    },
    {
      name: "the day's cap on writes",
      kind: "write",
      state: { writes: [CLOCK_START - 2 * HOUR_MS] },
      code: "rate_limited",
      reason: "writes_per_day",
    },
  ]

  for (const { name, kind, state, code, reason } of CASES) {
    test(`${name} refuses with no request, no sleep and no write to the state`, async () => {
      const fixture = await pacedFixture(CAPS)
      await fixture.seed(state)
      const before = await fixture.pacingText()

      const error = await toolError(kind === "write" ? fixture.write() : fixture.read())
      expect(error.code).toBe(code)
      expect(error.details?.reason).toBe(reason)
      expect(fixture.server.requests).toEqual([])
      expect(fixture.sleeps).toEqual([])
      expect(await fixture.pacingText()).toBe(before)
    })
  }

  test("the read caps do not stop a write, nor the write cap a read", async () => {
    const fixture = await pacedFixture(CAPS)
    await fixture.seed({ reads: READS_AT_HOUR_CAP })
    await fixture.write()
    await fixture.seed({ writes: [CLOCK_START - 2 * HOUR_MS] })
    await fixture.read()
    expect(fixture.server.requests).toHaveLength(2)
  })

  test("a refusal stored for other cookies lets these through", async () => {
    const fixture = await pacedFixture(CAPS)
    await fixture.seed({ refused: { ...refused, fingerprint: OTHER_FINGERPRINT } })
    expect(await fixture.read()).toEqual(ANSWER)
    expect(fixture.server.requests).toHaveLength(1)
  })

  test("a cap that clears with time lets the call through", async () => {
    const fixture = await pacedFixture(CAPS)
    await fixture.seed({ reads: READS_AT_HOUR_CAP })
    await toolError(fixture.read())
    fixture.clock.advance(HOUR_MS - 30 * MINUTE_MS)
    expect(await fixture.read()).toEqual(ANSWER)
  })

  test("a day's entries that have aged out do not count against the day's cap", async () => {
    const fixture = await pacedFixture(CAPS)
    await fixture.seed({ reads: [CLOCK_START - DAY_MS, CLOCK_START - DAY_MS - HOUR_MS, CLOCK_START - 2 * DAY_MS] })
    expect(await fixture.read()).toEqual(ANSWER)
    expect((await fixture.state()).reads).toEqual([CLOCK_START])
  })
})
