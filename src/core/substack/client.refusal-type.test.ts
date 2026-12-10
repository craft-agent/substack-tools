import { afterEach, describe, expect, test } from "bun:test"
import { closeFakeClients, fakeClient, isProfileRequest, jsonReply, toolError } from "./client.testing"
import type { FakeReply } from "./transport.testing"

afterEach(closeFakeClients)

const DRAFT_URL = "https://x.substack.com/api/v1/drafts/7"

/** Substack's own sentence, which never leaves the client. */
const SENTENCE = "Something went wrong, please sign out and in again."

const SIGNED_IN = jsonReply({ id: 42, name: "Someone" })

/** More bytes than a refusal's body is looked at for. */
const LONG = "x".repeat(5000)

/** A server that answers the profile as signed in and everything else with `other`. */
function serve(other: FakeReply) {
  return fakeClient((request) => (isProfileRequest(request) ? SIGNED_IN : other))
}

function typed(type: unknown, status: number, extra: Record<string, unknown> = {}): FakeReply {
  return jsonReply({ error: SENTENCE, type, ...extra }, { status })
}

describe("a refusal from Substack names its type", () => {
  for (const status of [401, 403]) {
    test(`${status} is forbidden with the type, after the profile is asked`, async () => {
      const fake = await serve(typed("not_permitted", status))
      const error = await toolError(fake.client.get(DRAFT_URL))
      expect(error.code).toBe("forbidden")
      expect(error.details).toEqual({ status, substack_type: "not_permitted" })
      expect(fake.server.requests.filter(isProfileRequest)).toHaveLength(1)
      expect(fake.client.report()).toEqual({ contacted: true, wrote: false, session: { active: true } })
    })
  }

  test("404 is not_found with the type", async () => {
    const fake = await serve(typed("post_not_found", 404))
    const error = await toolError(fake.client.get(DRAFT_URL))
    expect(error.code).toBe("not_found")
    expect(error.details).toEqual({ substack_type: "post_not_found" })
  })

  test("400 on a read and on a write is upstream_error with the type", async () => {
    for (const write of [false, true]) {
      const fake = await serve(typed("single", 400))
      const pending = write ? fake.client.send("POST", DRAFT_URL, {}) : fake.client.get(DRAFT_URL)
      const error = await toolError(pending)
      expect(error.code).toBe("upstream_error")
      expect(error.details).toEqual({ reason: "status", status: 400, substack_type: "single" })
    }
  })

  test("500 on a write is uncertain with the type, and on a read upstream_error", async () => {
    const write = await serve(typed("internal_error", 500))
    const uncertain = await toolError(write.client.send("POST", DRAFT_URL, {}))
    expect(uncertain.code).toBe("uncertain")
    expect(uncertain.details).toEqual({ reason: "status", status: 500, substack_type: "internal_error" })
    const read = await serve(typed("internal_error", 500))
    const upstream = await toolError(read.client.get(DRAFT_URL))
    expect(upstream.code).toBe("upstream_error")
    expect(upstream.details).toEqual({ reason: "status", status: 500, substack_type: "internal_error" })
  })

  test("a gzipped body is read the same", async () => {
    const fake = await serve(jsonReply({ error: SENTENCE, type: "single" }, { status: 400, gzip: true }))
    const error = await toolError(fake.client.get(DRAFT_URL))
    expect(error.details).toEqual({ reason: "status", status: 400, substack_type: "single" })
  })

  test("nothing of the body but the word reaches the message or the details", async () => {
    for (const status of [400, 403, 404, 500]) {
      const fake = await serve(typed("a_word", status, { detail: SENTENCE }))
      const error = await toolError(fake.client.send("POST", DRAFT_URL, {}))
      expect(error.message).not.toContain(SENTENCE)
      expect(JSON.stringify(error.details)).not.toContain(SENTENCE)
      expect(error.details?.substack_type).toBe("a_word")
    }
  })
})

describe("a refusal whose type is not a word, or not Substack's, names none", () => {
  const NONE: readonly (readonly [string, FakeReply])[] = [
    ["a sentence", typed(SENTENCE, 400)],
    ["capital letters", typed("Not_Permitted", 400)],
    ["a leading digit", typed("4xx", 400)],
    ["a hyphen", typed("not-permitted", 400)],
    ["65 characters", typed(`a${"b".repeat(64)}`, 400)],
    ["an empty string", typed("", 400)],
    ["a number", typed(7, 400)],
    ["an object", typed({ name: "single" }, 400)],
    ["no type", jsonReply({ error: SENTENCE }, { status: 400 })],
    ["an array", jsonReply([{ type: "single" }], { status: 400 })],
    ["a body that is not JSON", { status: 400, body: "single" }],
    ["a body too long", typed("single", 400, { pad: LONG })],
  ]

  for (const [name, reply] of NONE) {
    test(`${name}: no substack_type`, async () => {
      const fake = await serve(reply)
      const error = await toolError(fake.client.get(DRAFT_URL))
      expect(error.code).toBe("upstream_error")
      expect(error.details).toEqual({ reason: "status", status: 400 })
    })
  }

  test("64 characters is still a word", async () => {
    const word = `a${"b".repeat(63)}`
    const fake = await serve(typed(word, 400))
    const error = await toolError(fake.client.get(DRAFT_URL))
    expect(error.details?.substack_type).toBe(word)
  })

  test("a host outside Substack names none", async () => {
    for (const status of [400, 403, 404]) {
      const fake = await serve(typed("single", status))
      const error = await toolError(fake.client.get("https://example.com/post"))
      expect(error.details?.substack_type).toBeUndefined()
    }
  })

  test("a 404 with no type has no details, as before", async () => {
    const fake = await serve({ status: 404, body: "" })
    const error = await toolError(fake.client.get(DRAFT_URL))
    expect(error.code).toBe("not_found")
    expect(error.details).toBeUndefined()
  })
})

describe("what was judged before stays", () => {
  test("a rate limit and a challenge name no type", async () => {
    const limited = await serve(jsonReply({ type: "rate_limited" }, { status: 429 }))
    const rate = await toolError(limited.client.get(DRAFT_URL))
    expect(rate.code).toBe("rate_limited")
    expect(rate.details?.substack_type).toBeUndefined()
    const challenged = await serve({
      status: 403,
      headers: { "content-type": "text/html", "cf-mitigated": "challenge" },
      body: "<title>Just a moment</title>",
    })
    const challenge = await toolError(challenged.client.get(DRAFT_URL))
    expect(challenge.details).toEqual({ reason: "challenge" })
  })

  test("the confirmation type is still the confirmation, with no substack_type", async () => {
    const fake = await serve(typed("reauthentication_required", 403))
    const error = await toolError(fake.client.get(DRAFT_URL))
    expect(error.code).toBe("unauthenticated")
    expect(error.details).toEqual({ reason: "reauthentication", status: 403 })
  })

  test("a refused session names no type", async () => {
    const fake = await fakeClient(() => typed("not_signed_in", 401))
    const error = await toolError(fake.client.get(DRAFT_URL))
    expect(error.code).toBe("unauthenticated")
    expect(error.details).toEqual({ reason: "refused" })
  })
})
