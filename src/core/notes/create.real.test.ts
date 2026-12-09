import { afterEach, describe, expect, test } from "bun:test"
import { substackCall } from "../substack/call"
import { FAKE_COOKIE_HEADER, jsonReply, PROFILE_PATH, toolError } from "../substack/client.testing"
import { cookieVariable } from "../substack/cookies"
import { ownProfile } from "../substack/own-publication.testing"
import { cleanUpPaced, contextFor, ENV_PREFIX, pacedFixture, type PacedFixture } from "../substack/paced-call.testing"
import type { FakeReply, FakeRequest } from "../substack/transport.testing"
import { bareProfile, FEED_PARTS, NOTE_ID, noteArgs, NOTE_TEXT, NOTE_URL, postedNote } from "./notes.testing"
import { resolveNote } from "./resolve"
import { noteCreateOutput } from "./schemas"
import { postNote } from "./send"

afterEach(cleanUpPaced)

const FEED_PATH = "/api/v1/comment/feed/"

/** What the fake Substack answers by path, unless a test replaces it: a profile and the Note's id. */
type Routes = { profile?: Record<string, unknown>; post?: (request: FakeRequest) => FakeReply }

/** A fixture whose fake Substack answers the profile and the request that posts. */
async function substackFixture({ profile = ownProfile(), post = () => jsonReply(postedNote()) }: Routes = {}) {
  const fixture = await pacedFixture()
  fixture.respond((request) => {
    if (request.url === PROFILE_PATH) return jsonReply(profile)
    if (request.url === FEED_PATH) return post(request)
    throw new Error(`The fake was not told to answer ${request.url}.`)
  })
  const ctx = contextFor(fixture, { env: { [cookieVariable(ENV_PREFIX, "default")]: FAKE_COOKIE_HEADER } })
  return { fixture, call: substackCall(ctx, fixture.overrides), ctx }
}

/** What the fake server saw, as method and path. */
function seen(fixture: PacedFixture): string[] {
  return fixture.server.requests.map((request) => `${request.method} ${request.url}`)
}

describe("posting a Note through the real client", () => {
  test("a Note is one counted write: the profile, then the JSON POST to substack.com with the cookie", async () => {
    const { fixture, ctx, call } = await substackFixture()
    const result = await postNote(noteArgs(), ctx, call)
    expect(noteCreateOutput.safeParse(result).success).toBe(true)
    expect(result.posted).toEqual({ id: NOTE_ID, url: NOTE_URL })
    expect(seen(fixture)).toEqual([`GET ${PROFILE_PATH}`, `POST ${FEED_PATH}`])
    for (const request of fixture.server.requests) {
      expect(request.host).toBe("substack.com")
      expect(request.headers.cookie).toBe(FAKE_COOKIE_HEADER)
    }
    const post = fixture.server.requests[1]
    expect(post?.headers["content-type"]).toStartWith("application/json")
    expect(JSON.parse(post!.body)).toEqual({
      bodyJson: {
        type: "doc",
        attrs: { schemaVersion: "v1" },
        content: [{ type: "paragraph", content: [{ type: "text", text: NOTE_TEXT }] }],
      },
      ...FEED_PARTS,
    })
    const state = await fixture.state()
    expect(state.writes).toHaveLength(1)
    expect(state.reads).toEqual([])
  })

  test("an account that owns no publication posts the same", async () => {
    const { fixture, ctx, call } = await substackFixture({ profile: bareProfile() })
    const result = await postNote(noteArgs(), ctx, call)
    expect(result.posted.id).toBe(NOTE_ID)
    expect(seen(fixture)).toEqual([`GET ${PROFILE_PATH}`, `POST ${FEED_PATH}`])
  })

  test("a text that is refused is counted as nothing: no request, no read and no write", async () => {
    const { fixture, ctx, call } = await substackFixture()
    const error = await toolError(postNote({ text: " \n " }, ctx, call))
    expect(error.details).toEqual({ reason: "empty" })
    expect(seen(fixture)).toEqual([])
    const state = await fixture.state()
    expect([state.reads, state.writes]).toEqual([[], []])
  })

  test("a Note Substack refuses with a 400 is an upstream error, one counted write", async () => {
    const { fixture, ctx, call } = await substackFixture({ post: () => jsonReply({ error: "no" }, { status: 400 }) })
    const error = await toolError(postNote(noteArgs(), ctx, call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toMatchObject({ reason: "status", status: 400 })
    expect(seen(fixture).filter((line) => line.startsWith("POST"))).toHaveLength(1)
    expect((await fixture.state()).writes).toHaveLength(1)
  })

  test("a server error is uncertain, with one POST and no request after it", async () => {
    const { fixture, ctx, call } = await substackFixture({ post: () => jsonReply({ error: "boom" }, { status: 500 }) })
    const error = await toolError(postNote(noteArgs(), ctx, call))
    expect(error.code).toBe("uncertain")
    expect(error.details).toMatchObject({ reason: "status", status: 500, step: "post_note" })
    expect(seen(fixture)).toEqual([`GET ${PROFILE_PATH}`, `POST ${FEED_PATH}`])
    expect((await fixture.state()).writes).toHaveLength(1)
  })

  test("a reply that is not JSON, or has no id, is uncertain too, with one POST", async () => {
    for (const post of [() => ({ body: "<html>", headers: {} }), () => jsonReply({ ok: true })]) {
      const { fixture, ctx, call } = await substackFixture({ post })
      const error = await toolError(postNote(noteArgs(), ctx, call))
      expect(error.code).toBe("uncertain")
      expect(seen(fixture).filter((line) => line.startsWith("POST"))).toHaveLength(1)
    }
  })
})

describe("the description of a Note through the real client", () => {
  test("is one counted read of the profile and nothing else", async () => {
    const { fixture, ctx, call } = await substackFixture()
    const resolution = await resolveNote(noteArgs(), ctx, call)
    expect(resolution).toMatchObject({ userId: 7, handle: "annexample", unsettled: [] })
    expect(seen(fixture)).toEqual([`GET ${PROFILE_PATH}`])
    const state = await fixture.state()
    expect([state.reads.length, state.writes.length]).toEqual([1, 0])
  })
})
