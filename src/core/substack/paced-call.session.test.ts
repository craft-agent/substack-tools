import { afterEach, describe, expect, test } from "bun:test"
import { CLOCK_START, isProfileRequest, jsonReply, toolError } from "./client.testing"
import {
  ANSWER,
  FINGERPRINT,
  OTHER_COOKIES,
  OTHER_FINGERPRINT,
  cleanUpPaced,
  pacedFixture,
  type PacedFixture,
} from "./paced-call.testing"
import { MINUTE_MS, iso } from "./pacing.testing"
import type { FakeReply, FakeRequest } from "./transport.testing"

afterEach(cleanUpPaced)

const RETRY_AFTER_SECONDS = 120

const SIGNED_IN = jsonReply({ id: 42, name: "Someone" })

/** Answers the profile with `profile` and every other request with `other`. */
function respondWith(fixture: PacedFixture, other: FakeReply, profile: FakeReply): void {
  fixture.respond((request: FakeRequest) => (isProfileRequest(request) ? profile : other))
}

describe("pacedCall remembers Substack's rate limit", () => {
  test("a 429 is counted and stored, and the next call fails without a request until it ends", async () => {
    const fixture = await pacedFixture()
    fixture.respond(() => ({ status: 429, headers: { "retry-after": String(RETRY_AFTER_SECONDS) } }))
    const until = CLOCK_START + RETRY_AFTER_SECONDS * 1000

    expect((await toolError(fixture.read())).code).toBe("rate_limited")
    expect(await fixture.state()).toMatchObject({ reads: [CLOCK_START], rate_limited_until: iso(until) })

    const error = await toolError(fixture.read())
    expect(error.code).toBe("rate_limited")
    expect(error.details).toEqual({ reason: "substack", retry_at: iso(until) })
    expect(fixture.server.requests).toHaveLength(1)
    expect(fixture.sleeps).toEqual([])

    fixture.clock.set(until)
    fixture.respond(() => jsonReply(ANSWER))
    expect(await fixture.read()).toEqual(ANSWER)
    expect((await fixture.state()).rate_limited_until).toBeNull()
  })
})

describe("pacedCall remembers a refused session", () => {
  test("a profile refusal during the call is stored by fingerprint, and the same cookies are then refused without a request", async () => {
    const fixture = await pacedFixture()
    respondWith(fixture, { status: 403 }, { status: 401 })

    expect(await toolError(fixture.read())).toMatchObject({ code: "unauthenticated", details: { reason: "refused" } })
    expect((await fixture.state()).refused).toEqual({
      fingerprint: FINGERPRINT,
      error: "401 from the profile endpoint",
      at: iso(CLOCK_START),
    })
    expect(fixture.server.requests).toHaveLength(2)

    const again = await toolError(fixture.read())
    expect(again.code).toBe("unauthenticated")
    expect(again.details).toEqual({ reason: "refused", refused_at: iso(CLOCK_START) })
    expect(fixture.server.requests).toHaveLength(2)
    expect((await fixture.state()).reads).toEqual([CLOCK_START])
  })

  test("new cookies go through, and the refusal of the old ones stays until Substack says the session is live", async () => {
    const fixture = await pacedFixture()
    const refused = { fingerprint: FINGERPRINT, error: "suspended", at: iso(CLOCK_START - MINUTE_MS) }
    await fixture.seed({ refused })

    expect(await fixture.read({ cookies: OTHER_COOKIES })).toEqual(ANSWER)
    expect((await fixture.state()).refused).toEqual(refused)
  })

  test("a live profile clears a refusal stored for other cookies", async () => {
    const fixture = await pacedFixture()
    await fixture.seed({ refused: { fingerprint: OTHER_FINGERPRINT, error: "old", at: iso(CLOCK_START - MINUTE_MS) } })
    respondWith(fixture, { status: 403 }, SIGNED_IN)

    expect((await toolError(fixture.read())).code).toBe("forbidden")
    expect(await fixture.state()).toMatchObject({ reads: [CLOCK_START], refused: null })
  })

  test("a request Substack wants the person confirmed for remembers nothing against the session", async () => {
    const fixture = await pacedFixture()
    fixture.respond(() => jsonReply({ type: "reauthentication_required" }, { status: 403 }))

    expect(await toolError(fixture.read())).toMatchObject({
      code: "unauthenticated",
      details: { reason: "reauthentication" },
    })
    expect((await fixture.state()).refused).toBeNull()
    expect(fixture.server.requests).toHaveLength(1)

    expect((await toolError(fixture.read())).details).toMatchObject({ reason: "reauthentication" })
    expect(fixture.server.requests).toHaveLength(2)
  })

  test("a refusal found with a write is stored too", async () => {
    const fixture = await pacedFixture()
    respondWith(fixture, { status: 401 }, { status: 401 })

    expect((await toolError(fixture.write())).code).toBe("unauthenticated")
    expect(await fixture.state()).toMatchObject({
      reads: [],
      writes: [CLOCK_START],
      refused: { fingerprint: FINGERPRINT },
    })
  })
})
