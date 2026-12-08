import { afterEach, describe, expect, test } from "bun:test"
import { closeFakeClients, CLOCK_START, fakeClient, jsonReply, toolError } from "./client.testing"
import type { FakeReply } from "./transport.testing"

afterEach(closeFakeClients)

const URL_UNDER_TEST = "https://substack.com/api/v1/a?q=1"

/** The `Retry-After` header → seconds the limit lasts. */
const RETRY_AFTER: readonly (readonly [string | undefined, number])[] = [
  ["10", 60],
  ["60", 60],
  ["120", 120],
  ["86400", 86_400],
  ["999999", 86_400],
  [undefined, 900],
  ["Wed, 21 Oct 2026 07:28:00 GMT", 900],
  ["soon", 900],
  ["1.5", 900],
  ["-30", 900],
]

const CHALLENGE_PAGE = "<html><title>Just a moment...</title></html>"

async function failWith(reply: FakeReply) {
  const fake = await fakeClient(() => reply)
  const error = await toolError(fake.client.get(URL_UNDER_TEST))
  return { error, fake }
}

describe("429", () => {
  for (const [header, seconds] of RETRY_AFTER) {
    test(`Retry-After ${header ?? "missing"} lasts ${seconds} s from the clock`, async () => {
      const headers: Record<string, string> = header === undefined ? {} : { "retry-after": header }
      const fake = await fakeClient(() => ({ status: 429, headers }))
      fake.clock.set(CLOCK_START + 5000)
      const until = CLOCK_START + 5000 + seconds * 1000
      const error = await toolError(fake.client.get(URL_UNDER_TEST))
      expect(error).toMatchObject({
        code: "rate_limited",
        details: { reason: "substack", retry_at: new Date(until).toISOString() },
      })
      expect(error.message).toContain(new Date(until).toISOString())
      expect(fake.client.report()).toEqual({ contacted: true, wrote: false, rateLimitedUntil: until })
      expect(fake.server.requests).toHaveLength(1)
    })
  }

  test("beats a challenge's headers and page", async () => {
    const { error } = await failWith({
      status: 429,
      headers: { "cf-mitigated": "challenge", "content-type": "text/html" },
      body: CHALLENGE_PAGE,
    })
    expect(error.code).toBe("rate_limited")
  })

  test("on a send is the same failure, and is not retried", async () => {
    const fake = await fakeClient(() => ({ status: 429 }))
    const error = await toolError(fake.client.send("POST", URL_UNDER_TEST, {}))
    expect(error.code).toBe("rate_limited")
    expect(fake.server.requests).toHaveLength(1)
  })
})

describe("a bot-protection challenge", () => {
  const CHALLENGES: readonly (readonly [string, FakeReply])[] = [
    ["a cf-mitigated header", { headers: { "cf-mitigated": "challenge" }, body: "{}" }],
    ["a cf-mitigated header on a 403", { status: 403, headers: { "cf-mitigated": "challenge" } }],
    ["the page on a 200", { headers: { "content-type": "text/html" }, body: CHALLENGE_PAGE }],
    [
      "the page on a 503",
      { status: 503, headers: { "content-type": "Text/HTML; charset=UTF-8" }, body: CHALLENGE_PAGE },
    ],
    [
      "the page after 3,900 characters",
      { headers: { "content-type": "text/html" }, body: `${"x".repeat(3900)}Just a moment` },
    ],
  ]

  for (const [name, reply] of CHALLENGES) {
    test(`is ${name}, and says nothing about the session`, async () => {
      const { error, fake } = await failWith(reply)
      expect(error).toMatchObject({ code: "upstream_error", details: { reason: "challenge" } })
      expect(fake.server.requests).toHaveLength(1)
      expect(fake.client.report()).toEqual({ contacted: true, wrote: false })
    })
  }

  const NOT_CHALLENGES: readonly (readonly [string, FakeReply, string])[] = [
    ["an empty cf-mitigated header", { headers: { "cf-mitigated": " " }, body: "{}" }, "ok"],
    ["a page without the words", { headers: { "content-type": "text/html" }, body: "<html></html>" }, "not_json"],
    [
      "the words after 4,000 characters",
      { headers: { "content-type": "text/html" }, body: `${"x".repeat(4000)}Just a moment` },
      "not_json",
    ],
    [
      "the words in another content type",
      { headers: { "content-type": "text/plain" }, body: CHALLENGE_PAGE },
      "not_json",
    ],
  ]

  for (const [name, reply, outcome] of NOT_CHALLENGES) {
    test(`is not ${name}`, async () => {
      const fake = await fakeClient(() => reply)
      if (outcome === "ok") expect(await fake.client.get(URL_UNDER_TEST)).toEqual({})
      else expect((await toolError(fake.client.get(URL_UNDER_TEST))).details).toEqual({ reason: outcome })
    })
  }
})

describe("other answers", () => {
  test("404 is not_found, naming the host and the path but not the query", async () => {
    const { error, fake } = await failWith({ status: 404, body: "gone" })
    expect(error.code).toBe("not_found")
    expect(error.message).toContain("substack.com/api/v1/a")
    expect(error.message).not.toContain("q=1")
    expect(fake.client.report()).toEqual({ contacted: true, wrote: false })
  })

  for (const status of [400, 410, 500, 502, 503]) {
    test(`${status} is upstream_error with its status`, async () => {
      const { error } = await failWith({ status, body: "secret page text" })
      expect(error).toMatchObject({ code: "upstream_error", details: { reason: "status", status } })
      expect(error.message).not.toContain("secret page text")
    })
  }

  test("a 2xx body that is not JSON is upstream_error not_json", async () => {
    const { error } = await failWith({ body: "<p>hello</p>" })
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "not_json" } })
    expect(error.message).not.toContain("hello")
  })

  test("a 2xx body of invalid UTF-8 is not_json", async () => {
    const { error } = await failWith({ body: Buffer.from([0x7b, 0xff, 0x7d]) })
    expect(error.details).toEqual({ reason: "not_json" })
  })

  test("a read's JSON comes back as it is, and does not mark the session active", async () => {
    const fake = await fakeClient(() => jsonReply({ posts: [1, 2], title: "Hi" }))
    expect(await fake.client.get(URL_UNDER_TEST)).toEqual({ posts: [1, 2], title: "Hi" })
    expect(fake.client.report()).toEqual({ contacted: true, wrote: false })
    expect(fake.server.requests).toHaveLength(1)
  })
})
