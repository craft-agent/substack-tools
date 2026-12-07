import type { ClientRequest, IncomingMessage } from "node:http"
import type { RequestOptions } from "node:https"
import { afterEach, describe, expect, test } from "bun:test"
import { substackCall } from "../substack/call"
import { FAKE_COOKIE_HEADER, jsonReply } from "../substack/client.testing"
import { cleanUpPaced, contextFor, pacedFixture, type PacedFixture } from "../substack/paced-call.testing"
import type { Connect } from "../substack/transport"
import { postBody, POST_ID, postWrapper, viewArgs } from "./posts.testing"
import { readPost } from "./view"

afterEach(cleanUpPaced)

/** The form of `Connect` that takes options, the one the transport calls. */
type OptionsConnect = (options: RequestOptions, callback?: (response: IncomingMessage) => void) => ClientRequest

/**
 * A fixture whose server answers the by-id read with a wrapper and anything
 * else with the bare post, and a call over it. The `lookup` a custom domain's
 * connection pins is taken off before the fake sees the request, as the fake
 * would dial the name through it and leave the machine.
 */
async function viewFixture(): Promise<{ fixture: PacedFixture; call: ReturnType<typeof substackCall> }> {
  const fixture = await pacedFixture()
  fixture.respond((request) =>
    jsonReply(request.url.startsWith("/api/v1/posts/by-id/") ? postWrapper(postBody()) : postBody()),
  )
  const connect = ((options: RequestOptions, callback?: (response: IncomingMessage) => void) => {
    const { lookup: _pinned, ...rest } = options
    return (fixture.server.connect as OptionsConnect)(rest, callback)
  }) as Connect
  return { fixture, call: substackCall(contextFor(fixture), { ...fixture.overrides, connect }) }
}

describe("readPost through the real client", () => {
  test("a post on a custom domain is found without the cookie and read with it on substack.com, as one read", async () => {
    const { fixture, call } = await viewFixture()
    const result = await readPost(viewArgs({ post: "https://www.lenny.example/p/post-1" }), call)
    expect(result.post.id).toBe(POST_ID)
    const [lookup, byId] = fixture.server.requests
    expect(fixture.server.requests).toHaveLength(2)
    expect(lookup).toMatchObject({ method: "GET", host: "www.lenny.example", url: "/api/v1/posts/post-1" })
    expect(Object.keys(lookup!.headers)).not.toContain("cookie")
    expect(byId).toMatchObject({ method: "GET", host: "substack.com", url: `/api/v1/posts/by-id/${POST_ID}` })
    expect(byId!.headers.cookie).toBe(FAKE_COOKIE_HEADER)
    expect((await fixture.state()).reads).toHaveLength(1)
  })

  test("a post on a Substack host is looked up and read with the cookie, as one read", async () => {
    const { fixture, call } = await viewFixture()
    await readPost(viewArgs(), call)
    expect(fixture.server.requests.map((request) => [request.host, request.url])).toEqual([
      ["ann.substack.com", "/api/v1/posts/post-1"],
      ["substack.com", `/api/v1/posts/by-id/${POST_ID}`],
    ])
    for (const request of fixture.server.requests) expect(request.headers.cookie).toBe(FAKE_COOKIE_HEADER)
    expect((await fixture.state()).reads).toHaveLength(1)
  })

  test("a post read by its id is one request and one read", async () => {
    const { fixture, call } = await viewFixture()
    await readPost(viewArgs({ post: String(POST_ID) }), call)
    expect(fixture.server.requests.map((request) => request.url)).toEqual([`/api/v1/posts/by-id/${POST_ID}`])
    expect((await fixture.state()).reads).toHaveLength(1)
  })

  test("a bad post costs no request and no read", async () => {
    const { fixture, call } = await viewFixture()
    await readPost(viewArgs({ post: "https://127.0.0.1/p/x" }), call).catch(() => undefined)
    expect(fixture.server.requests).toEqual([])
    expect((await fixture.state()).reads).toEqual([])
  })
})
