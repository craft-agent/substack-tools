import { afterEach, describe, expect, test } from "bun:test"
import type { ErrorCode } from "../errors"
import {
  closeFakeClients,
  fakeClient,
  FAKE_COOKIE_HEADER,
  isProfileRequest,
  jsonReply,
  toolError,
} from "./client.testing"
import type { FakeReply } from "./transport.testing"

afterEach(closeFakeClients)

const POST_URL = "https://x.substack.com/api/v1/posts/7"

const SIGNED_IN = jsonReply({ id: 42, name: "Someone" })

/** A server that answers the profile with `profile` and everything else with `other`. */
function serve(other: FakeReply, profile: FakeReply) {
  return fakeClient((request) => (isProfileRequest(request) ? profile : other))
}

function profileRequests(fake: Awaited<ReturnType<typeof serve>>) {
  return fake.server.requests.filter(isProfileRequest)
}

describe("a 401 or 403 on a read or a write", () => {
  for (const status of [401, 403]) {
    test(`${status} with a signed-in profile is forbidden, and the session active`, async () => {
      const fake = await serve({ status }, SIGNED_IN)
      const error = await toolError(fake.client.get(POST_URL))
      expect(error).toMatchObject({ code: "forbidden", details: { status } })
      expect(error.message).toContain("x.substack.com/api/v1/posts/7")
      expect(fake.client.report()).toEqual({ contacted: true, wrote: false, session: { active: true } })
      expect(fake.server.requests.map((request) => request.url)).toEqual([
        "/api/v1/posts/7",
        "/api/v1/user/profile/self",
      ])
      expect(profileRequests(fake)[0]).toMatchObject({ host: "substack.com", headers: { cookie: FAKE_COOKIE_HEADER } })
    })

    test(`${status} with a refused profile is unauthenticated, and the session inactive`, async () => {
      const fake = await serve({ status: 403 }, { status })
      const error = await toolError(fake.client.get(POST_URL))
      expect(error).toMatchObject({ code: "unauthenticated", details: { reason: "refused" } })
      expect(fake.client.report()).toEqual({
        contacted: true,
        wrote: false,
        session: { active: false, error: `${status} from the profile endpoint` },
      })
    })
  }

  const NO_USER: readonly (readonly [string, FakeReply])[] = [
    ["an empty object", jsonReply({})],
    ["a zero id", jsonReply({ id: 0 })],
    ["an empty id", jsonReply({ id: "" })],
    ["an id that is no id", jsonReply({ id: { n: 1 } })],
    ["a list", jsonReply([{ id: 1 }])],
    ["null", jsonReply(null)],
  ]

  for (const [name, profile] of NO_USER) {
    test(`a profile of ${name} is a refused session`, async () => {
      const fake = await serve({ status: 401 }, profile)
      expect(await toolError(fake.client.get(POST_URL))).toMatchObject({ code: "unauthenticated" })
      expect(fake.client.report().session).toEqual({ active: false, error: "no signed-in user" })
    })
  }

  test("a profile that cannot be had gives its own failure, and no verdict on the session", async () => {
    const failures: readonly (readonly [FakeReply, ErrorCode, string | undefined])[] = [
      [{ status: 429, headers: { "retry-after": "120" } }, "rate_limited", "substack"],
      [{ status: 500 }, "upstream_error", "status"],
      [{ status: 503, headers: { "cf-mitigated": "challenge" } }, "upstream_error", "challenge"],
      [{ body: "<p>hi</p>" }, "upstream_error", "not_json"],
      [{ status: 302, headers: { location: "https://substack.com/x" } }, "upstream_error", "redirect"],
      [{ status: 404 }, "not_found", undefined],
    ]
    for (const [profile, code, reason] of failures) {
      const fake = await serve({ status: 403 }, profile)
      const error = await toolError(fake.client.get(POST_URL))
      expect(error.code).toBe(code)
      expect(error.details?.reason).toBe(reason)
      expect(error.message).toContain("user/profile/self")
      expect(fake.client.report().session).toBeUndefined()
      await fake.server.close()
    }
  })

  test("a rate limit on the profile is recorded", async () => {
    const fake = await serve({ status: 403 }, { status: 429 })
    await toolError(fake.client.get(POST_URL))
    expect(fake.client.report().rateLimitedUntil).toBeGreaterThan(fake.clock.now())
  })

  test("a 401 on a custom domain is checked with the signed-in session", async () => {
    const fake = await fakeClient((request) => (isProfileRequest(request) ? SIGNED_IN : { status: 401 }))
    const error = await toolError(fake.client.get("https://example.com/post"))
    expect(error.code).toBe("forbidden")
    const [original, profile] = fake.server.requests
    expect(Object.keys(original!.headers)).not.toContain("cookie")
    expect(profile).toMatchObject({ host: "substack.com", headers: { cookie: FAKE_COOKIE_HEADER } })
    expect(fake.pinned.map((lookup) => lookup !== undefined)).toEqual([true, false])
  })

  test("a refused write is checked the same way, and not sent again", async () => {
    const fake = await serve({ status: 403 }, SIGNED_IN)
    const error = await toolError(fake.client.send("POST", POST_URL, { a: 1 }))
    expect(error.code).toBe("forbidden")
    expect(fake.server.requests.map((request) => request.method)).toEqual(["POST", "GET"])
  })

  test("a 401 after a redirect is judged by the URL that answered", async () => {
    const fake = await fakeClient((request) => {
      if (isProfileRequest(request)) return SIGNED_IN
      return request.url === "/a" ? { status: 302, headers: { location: "/b" } } : { status: 403 }
    })
    const error = await toolError(fake.client.get("https://substack.com/a"))
    expect(error.message).toContain("substack.com/b")
  })
})

describe("one profile check for each client", () => {
  test("two refused reads ask the profile once, and the second repeats the verdict", async () => {
    const fake = await serve({ status: 403 }, SIGNED_IN)
    expect((await toolError(fake.client.get(POST_URL))).code).toBe("forbidden")
    expect((await toolError(fake.client.get("https://substack.com/api/v1/other"))).message).toContain("/api/v1/other")
    expect(profileRequests(fake)).toHaveLength(1)
    expect(fake.server.requests).toHaveLength(3)
  })

  test("a refused profile is not asked again either", async () => {
    const fake = await serve({ status: 401 }, { status: 401 })
    await toolError(fake.client.get(POST_URL))
    expect((await toolError(fake.client.get(POST_URL))).code).toBe("unauthenticated")
    expect(profileRequests(fake)).toHaveLength(1)
  })

  test("a failed profile check is repeated as it was, without a second request", async () => {
    const fake = await serve({ status: 401 }, { status: 500 })
    await toolError(fake.client.get(POST_URL))
    expect((await toolError(fake.client.send("PUT", POST_URL, {}))).details).toEqual({ reason: "status", status: 500 })
    expect(profileRequests(fake)).toHaveLength(1)
  })

  test("a read that succeeds asks nothing", async () => {
    const fake = await serve(jsonReply({}), SIGNED_IN)
    await fake.client.get(POST_URL)
    expect(profileRequests(fake)).toHaveLength(0)
  })
})

describe("profile()", () => {
  test("returns the user as Substack sent it and marks the session active", async () => {
    const fake = await serve({}, jsonReply({ id: "u-1", handle: "someone", extra: { a: [1] } }))
    expect(await fake.client.profile()).toEqual({ id: "u-1", handle: "someone", extra: { a: [1] } })
    expect(fake.client.report()).toEqual({ contacted: true, wrote: false, session: { active: true } })
    expect(fake.server.requests[0]).toMatchObject({
      method: "GET",
      url: "/api/v1/user/profile/self",
      headers: { cookie: FAKE_COOKIE_HEADER },
    })
  })

  for (const status of [401, 403]) {
    test(`${status} is unauthenticated, from one request and no check`, async () => {
      const fake = await serve({}, { status })
      const error = await toolError(fake.client.profile())
      expect(error).toMatchObject({ code: "unauthenticated", details: { reason: "refused" } })
      expect(fake.server.requests).toHaveLength(1)
      expect(fake.client.report().session).toEqual({ active: false, error: `${status} from the profile endpoint` })
    })
  }

  test("a 2xx without a user is unauthenticated with no signed-in user", async () => {
    const fake = await serve({}, jsonReply({ message: "hello" }))
    expect((await toolError(fake.client.profile())).code).toBe("unauthenticated")
    expect(fake.client.report().session).toEqual({ active: false, error: "no signed-in user" })
  })

  test("any other failure is thrown as it is, with no verdict", async () => {
    const fake = await serve({}, { status: 500 })
    expect((await toolError(fake.client.profile())).details).toEqual({ reason: "status", status: 500 })
    expect(fake.client.report().session).toBeUndefined()
  })
})
