import { afterEach, describe, expect, test } from "bun:test"
import { closeFakeClients, fakeClient, isProfileRequest, jsonReply, toolError } from "./client.testing"
import type { FakeReply } from "./transport.testing"

afterEach(closeFakeClients)

const RELEASE_URL = "https://x.substack.com/api/v1/drafts/7/scheduled_release"

const SENTENCE = "Please sign out and sign in again."

const SIGNED_IN = jsonReply({ id: 42, name: "Someone" })

const MESSAGE =
  "x.substack.com/api/v1/drafts/7/scheduled_release was refused: Substack asks the person to confirm that it is them, " +
  "with a code it emails or an authenticator app shows, before it does this. " +
  "Signing in again does not do it, and other calls still work with the session."

const BODY = { error: SENTENCE, type: "reauthentication_required" }

/** More bytes than a refusal's body is looked at for. */
const LONG = "x".repeat(5000)

/** A server that answers the profile as signed in and everything else with `other`. */
function serve(other: FakeReply) {
  return fakeClient((request) => (isProfileRequest(request) ? SIGNED_IN : other))
}

function profileRequests(fake: Awaited<ReturnType<typeof serve>>) {
  return fake.server.requests.filter(isProfileRequest)
}

describe("a refusal that asks for the person to be confirmed", () => {
  for (const status of [401, 403]) {
    test(`${status} on a write is unauthenticated, from one request and no check`, async () => {
      const fake = await serve(jsonReply(BODY, { status }))
      const error = await toolError(fake.client.send("POST", RELEASE_URL, { trigger_at: "2026-12-20T09:00:00Z" }))
      expect(error.code).toBe("unauthenticated")
      expect(error.details).toEqual({ reason: "reauthentication", status })
      expect(error.message).toBe(MESSAGE)
      expect(fake.server.requests).toHaveLength(1)
      expect(fake.client.report()).toEqual({ contacted: true, wrote: true })
    })

    test(`${status} on a read is the same error`, async () => {
      const fake = await serve(jsonReply(BODY, { status }))
      const error = await toolError(fake.client.get(RELEASE_URL))
      expect(error.code).toBe("unauthenticated")
      expect(error.details).toEqual({ reason: "reauthentication", status })
      expect(error.message).toBe(MESSAGE)
      expect(fake.server.requests).toHaveLength(1)
      expect(fake.client.report()).toEqual({ contacted: true, wrote: false })
    })
  }

  test("a gzipped body is read the same", async () => {
    const fake = await serve(jsonReply(BODY, { status: 403, gzip: true }))
    const error = await toolError(fake.client.get(RELEASE_URL))
    expect(error.details).toEqual({ reason: "reauthentication", status: 403 })
    expect(profileRequests(fake)).toHaveLength(0)
  })

  test("nothing of the body's own text is in the message or the details", async () => {
    const fake = await serve(jsonReply(BODY, { status: 403 }))
    const error = await toolError(fake.client.get(RELEASE_URL))
    expect(error.message).not.toContain(SENTENCE)
    expect(JSON.stringify(error.details)).not.toContain(SENTENCE)
  })
})

describe("a refusal that does not ask for the person to be confirmed is judged as before", () => {
  const OTHERS: readonly (readonly [string, FakeReply])[] = [
    ["another type", jsonReply({ error: SENTENCE, type: "something_else" }, { status: 403 })],
    ["no type", jsonReply({ error: SENTENCE }, { status: 403 })],
    ["an array", jsonReply([{ type: "reauthentication_required" }], { status: 403 })],
    ["a body that is not JSON", { status: 403, body: "reauthentication_required" }],
    ["a body too long", jsonReply({ ...BODY, pad: LONG }, { status: 403 })],
  ]

  for (const [name, reply] of OTHERS) {
    test(`${name}: the profile is asked, and it is forbidden`, async () => {
      const fake = await serve(reply)
      const error = await toolError(fake.client.get(RELEASE_URL))
      expect(error).toMatchObject({ code: "forbidden", details: { status: 403 } })
      expect(profileRequests(fake)).toHaveLength(1)
      expect(fake.client.report()).toEqual({ contacted: true, wrote: false, session: { active: true } })
    })
  }

  test("a host outside Substack is checked against the profile", async () => {
    const fake = await serve(jsonReply(BODY, { status: 403 }))
    const error = await toolError(fake.client.get("https://example.com/post"))
    expect(error.code).toBe("forbidden")
    expect(profileRequests(fake)).toHaveLength(1)
  })

  test("the same body with status 400 on a write is upstream_error", async () => {
    const fake = await serve(jsonReply(BODY, { status: 400 }))
    const error = await toolError(fake.client.send("POST", RELEASE_URL, {}))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toMatchObject({ reason: "status", status: 400 })
  })

  test("the same body with status 500 on a write is uncertain", async () => {
    const fake = await serve(jsonReply(BODY, { status: 500 }))
    const error = await toolError(fake.client.send("POST", RELEASE_URL, {}))
    expect(error.code).toBe("uncertain")
  })
})
