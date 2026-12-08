import { afterEach, describe, expect, test } from "bun:test"
import type { ErrorCode } from "../errors"
import { MAX_REPLY_BYTES } from "./client"
import {
  closeFakeClients,
  FAKE_COOKIE_HEADER,
  FAKE_COOKIE_TEXTS,
  FAKE_SID,
  fakeClient,
  isProfileRequest,
  jsonReply,
  MAY_HAVE_BEEN_CARRIED_OUT,
  toolError,
} from "./client.testing"
import { MASK } from "./mask"
import { refusingConnect, type FakeReply } from "./transport.testing"

afterEach(closeFakeClients)

const WRITE_URL = "https://substack.com/api/v1/drafts?q=1"

/** A call limit short enough for a hung request to be given up on in a test. */
const SHORT_LIMIT_MS = 60

const CHALLENGE_PAGE = "<html><title>Just a moment...</title></html>"

/** What a reply came to: the error's code and `details`. */
type Outcome = { code: ErrorCode; details?: Record<string, unknown> }

/** Replies and what a write and a read make of each; a reply that is the same for both is in `SAME`. */
const DIFFERENT: readonly (readonly [string, FakeReply, Outcome, Outcome])[] = [
  ["500", { status: 500, body: "secret page text" }, ...status("uncertain", 500)],
  ["502", { status: 502 }, ...status("uncertain", 502)],
  ["503", { status: 503 }, ...status("uncertain", 503)],
  ["304", { status: 304 }, ...status("uncertain", 304)],
  ["300", { status: 300 }, ...status("uncertain", 300)],
  ["a 301 without a location", { status: 301 }, ...status("uncertain", 301)],
  [
    "a 2xx body that is not JSON",
    { body: "<p>secret page text</p>" },
    { code: "uncertain", details: { reason: "not_json" } },
    { code: "upstream_error", details: { reason: "not_json" } },
  ],
  [
    "a 2xx body of invalid UTF-8",
    { body: Buffer.from([0x7b, 0xff, 0x7d]) },
    { code: "uncertain", details: { reason: "not_json" } },
    { code: "upstream_error", details: { reason: "not_json" } },
  ],
  [
    "a 2xx page of something else",
    { headers: { "content-type": "text/html" }, body: "<html></html>" },
    { code: "uncertain", details: { reason: "not_json" } },
    { code: "upstream_error", details: { reason: "not_json" } },
  ],
]

/** Replies a write and a read make the same of. */
const SAME: readonly (readonly [string, FakeReply, Outcome])[] = [
  ["429", { status: 429 }, { code: "rate_limited", details: { reason: "substack" } }],
  ["404", { status: 404 }, { code: "not_found" }],
  ["a challenge on a 200", { headers: { "cf-mitigated": "challenge" }, body: "{}" }, challenge()],
  [
    "a challenge page on a 503",
    { status: 503, headers: { "content-type": "text/html" }, body: CHALLENGE_PAGE },
    challenge(),
  ],
  ...[400, 409, 410, 422, 499].map((code): [string, FakeReply, Outcome] => [
    `${code}`,
    { status: code, body: "secret page text" },
    { code: "upstream_error", details: { reason: "status", status: code } },
  ]),
]

/** What a status outside 2xx comes to for a write and for a read. */
function status(writeCode: ErrorCode, code: number): [Outcome, Outcome] {
  const details = { reason: "status", status: code }
  return [
    { code: writeCode, details },
    { code: "upstream_error", details },
  ]
}

/** What a bot-protection challenge comes to, for a write and for a read alike. */
function challenge(): Outcome {
  return { code: "upstream_error", details: { reason: "challenge" } }
}

describe("a write's answer", () => {
  for (const [name, reply, written, read] of DIFFERENT) {
    test(`${name} is ${written.code}, and for a read ${read.code}`, async () => {
      const writer = await fakeClient(() => reply)
      const error = await toolError(writer.client.send("POST", WRITE_URL, { a: 1 }))
      expect(error).toMatchObject(written)
      expect(error.message).toContain("substack.com/api/v1/drafts")
      expect(error.message).toContain(MAY_HAVE_BEEN_CARRIED_OUT)
      for (const hidden of ["q=1", "secret page text"]) expect(error.message).not.toContain(hidden)
      expect(writer.server.requests).toHaveLength(1)
      expect(writer.client.report()).toEqual({ contacted: true, wrote: true })

      const reader = await fakeClient(() => reply)
      expect(await toolError(reader.client.get(WRITE_URL))).toMatchObject(read)
      expect(reader.client.report()).toEqual({ contacted: true, wrote: false })
    })
  }

  for (const [name, reply, outcome] of SAME) {
    test(`${name} is ${outcome.code} for a write as for a read`, async () => {
      const writer = await fakeClient(() => reply)
      const error = await toolError(writer.client.send("POST", WRITE_URL, { a: 1 }))
      expect(error).toMatchObject(outcome)
      expect(error.message).not.toContain("secret page text")
      expect(writer.server.requests).toHaveLength(1)
      expect(writer.client.report()).toMatchObject({ contacted: true, wrote: true })

      const reader = await fakeClient(() => reply)
      expect(await toolError(reader.client.get(WRITE_URL))).toMatchObject(outcome)
    })
  }

  test("an empty 2xx body is null, and a JSON one is as it was sent", async () => {
    const empty = await fakeClient(() => ({ status: 204 }))
    expect(await empty.client.send("DELETE", WRITE_URL)).toBeNull()
    const full = await fakeClient(() => jsonReply({ id: 7 }, { status: 201 }))
    expect(await full.client.send("POST", WRITE_URL, {})).toEqual({ id: 7 })
    expect(full.client.report()).toEqual({ contacted: true, wrote: true })
  })

  test("a redirect is uncertain, never followed, and sent once", async () => {
    const fake = await fakeClient(() => ({ status: 302, headers: { location: "https://substack.com/api/v1/b?x=1" } }))
    const error = await toolError(fake.client.send("POST", WRITE_URL, { a: 1 }))
    expect(error).toMatchObject({ code: "uncertain", details: { reason: "redirect" } })
    expect(error.message).toContain("substack.com/api/v1/drafts")
    expect(error.message).toContain(MAY_HAVE_BEEN_CARRIED_OUT)
    expect(error.message).not.toContain("api/v1/b")
    expect(fake.server.requests.map((request) => request.url)).toEqual(["/api/v1/drafts?q=1"])
  })
})

describe("a write that is refused", () => {
  for (const code of [401, 403]) {
    test(`${code} with a signed-in profile is forbidden, and with a refused one unauthenticated`, async () => {
      const signedIn = await fakeClient((request) =>
        isProfileRequest(request) ? jsonReply({ id: 42 }) : { status: code },
      )
      expect(await toolError(signedIn.client.send("POST", WRITE_URL, {}))).toMatchObject({
        code: "forbidden",
        details: { status: code },
      })
      expect(signedIn.server.requests.map((request) => request.method)).toEqual(["POST", "GET"])
      expect(signedIn.client.report()).toEqual({ contacted: true, wrote: true, session: { active: true } })

      const refused = await fakeClient((request) => (isProfileRequest(request) ? { status: code } : { status: 403 }))
      expect(await toolError(refused.client.send("POST", WRITE_URL, {}))).toMatchObject({
        code: "unauthenticated",
        details: { reason: "refused" },
      })
      expect(refused.server.requests).toHaveLength(2)
    })
  }
})

describe("a write whose connection failed", () => {
  const TRANSPORT: readonly (readonly [string, FakeReply, string])[] = [
    ["a connection closed without a reply", { destroy: true }, "broken"],
    ["a reply cut short", { truncate: true, body: "x".repeat(100) }, "broken"],
    ["a body that is not gzip", { headers: { "content-encoding": "gzip" }, body: "not gzip at all" }, "broken"],
    ["a reply over 8 MiB", { body: Buffer.alloc(MAX_REPLY_BYTES + 1, 0x20) }, "too_large"],
    ["a server that never answers", { hang: true }, "timeout"],
  ]

  for (const [name, reply, reason] of TRANSPORT) {
    test(`${name} is uncertain ${reason} for a write, and upstream_error for a read`, async () => {
      const writer = await fakeClient(() => reply, { limitMs: SHORT_LIMIT_MS })
      const error = await toolError(writer.client.send("POST", WRITE_URL, { a: 1 }))
      expect(error).toMatchObject({ code: "uncertain", details: { reason } })
      expect(error.message).toContain("substack.com/api/v1/drafts")
      expect(error.message).toContain(MAY_HAVE_BEEN_CARRIED_OUT)
      expect(error.message).not.toContain("q=1")
      expect(writer.server.requests).toHaveLength(1)
      expect(writer.client.report()).toEqual({ contacted: true, wrote: true })

      const reader = await fakeClient(() => reply, { limitMs: SHORT_LIMIT_MS })
      expect(await toolError(reader.client.get(WRITE_URL))).toMatchObject({
        code: "upstream_error",
        details: { reason },
      })
    })
  }

  test("a connection never made is unreachable as before, and nothing was written", async () => {
    const fake = await fakeClient(undefined, { base: await refusingConnect() })
    const error = await toolError(fake.client.send("POST", WRITE_URL, {}))
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "unreachable" } })
    expect(fake.client.report()).toEqual({ contacted: false, wrote: false })
  })

  test("a connect that throws is an internal_error, and nothing was written", async () => {
    const fake = await fakeClient(undefined, {
      base: () => {
        throw new Error("boom")
      },
    })
    expect(await toolError(fake.client.send("POST", WRITE_URL, {}))).toMatchObject({ code: "internal_error" })
    expect(fake.client.report()).toEqual({ contacted: false, wrote: false })
  })
})

describe("a write that never left", () => {
  test("a host that is not Substack's is refused, and wrote stays false after an earlier read", async () => {
    const fake = await fakeClient()
    await fake.client.get("https://substack.com/api/v1/a")
    const error = await toolError(fake.client.send("POST", "https://example.com/api", { a: 1 }))
    expect(error).toMatchObject({ code: "invalid_argument", details: { reason: "not_substack" } })
    expect(fake.server.requests).toHaveLength(1)
    expect(fake.client.report()).toEqual({ contacted: true, wrote: false })
  })

  test("a host that is not Substack's, with nothing before it, sets neither contacted nor wrote", async () => {
    const fake = await fakeClient()
    await toolError(fake.client.send("POST", "https://example.com/api", {}))
    expect(fake.client.report()).toEqual({ contacted: false, wrote: false })
  })

  test("a call whose time ran out after a read is a timeout as before, and wrote stays false", async () => {
    const fake = await fakeClient(undefined, { limitMs: 1000 })
    await fake.client.get("https://substack.com/api/v1/a")
    fake.clock.advance(1000)
    const error = await toolError(fake.client.send("POST", WRITE_URL, {}))
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "timeout" } })
    expect(fake.server.requests).toHaveLength(1)
    expect(fake.client.report()).toEqual({ contacted: true, wrote: false })
  })
})

describe("what an uncertain write shows", () => {
  test("none of a cookie, whatever the reply and the path echo", async () => {
    const fake = await fakeClient((request) => ({
      status: 500,
      body: JSON.stringify({ cookie: request.headers.cookie }),
      headers: { "x-echo": FAKE_COOKIE_HEADER },
    }))
    const error = await toolError(fake.client.send("POST", `https://substack.com/${FAKE_SID}/x`, { a: FAKE_SID }))
    expect(error.code).toBe("uncertain")
    expect(error.message).toContain(`${MASK}/x`)
    const shown = [error.message, JSON.stringify(error.details ?? null), error.stack, String(error.cause)].join("\n")
    for (const spelling of [...FAKE_COOKIE_TEXTS, FAKE_COOKIE_HEADER]) expect(shown).not.toContain(spelling)
    expect(JSON.stringify(fake.client.report())).not.toContain(FAKE_SID)
  })
})
