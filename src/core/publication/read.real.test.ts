import { afterEach, describe, expect, test } from "bun:test"
import { substackCall } from "../substack/call"
import { FAKE_COOKIE_HEADER, jsonReply, PROFILE_PATH } from "../substack/client.testing"
import { ownMembership, ownProfile, profileWith } from "../substack/own-publication.testing"
import { cleanUpPaced, contextFor, pacedFixture } from "../substack/paced-call.testing"
import { publishedItem, publishedReply, publishedArgs, statsArgs, summaryReply } from "./publication.testing"
import { readPublished } from "./published"
import { publicationReadOutput } from "./schemas"
import { readStats } from "./stats"

afterEach(cleanUpPaced)

/** A fixture whose server answers the profile with `profile`, the published posts and the summary, and a call over it. */
async function publicationFixture(profile: unknown = ownProfile()) {
  const fixture = await pacedFixture()
  fixture.respond((request) => {
    if (request.url === PROFILE_PATH) return jsonReply(profile)
    if (request.url.startsWith("/api/v1/post_management/published")) {
      return jsonReply(publishedReply([publishedItem(4), publishedItem(3)]))
    }
    return jsonReply(summaryReply())
  })
  return { fixture, call: substackCall(contextFor(fixture), fixture.overrides) }
}

describe("the publication reads through the real client", () => {
  test("`published` asks the profile on substack.com and the page on the subdomain, with the cookie, as one read", async () => {
    const { fixture, call } = await publicationFixture()
    const result = await readPublished(publishedArgs(), call)
    expect(result.posts.map((post) => post.id)).toEqual([4, 3])
    expect(result.posts[0]!.stats).toEqual({ views: 120, opens: 80 })
    expect(publicationReadOutput.safeParse(result).success).toBe(true)
    expect(fixture.server.requests.map((request) => [request.method, request.host, request.url])).toEqual([
      ["GET", "substack.com", PROFILE_PATH],
      [
        "GET",
        "ann.substack.com",
        "/api/v1/post_management/published?offset=0&limit=20&order_by=post_date&order_direction=desc",
      ],
    ])
    for (const request of fixture.server.requests) expect(request.headers.cookie).toBe(FAKE_COOKIE_HEADER)
    expect((await fixture.state()).reads).toHaveLength(1)
  })

  test("`stats` asks the profile and the summary, with the cookie, as one read", async () => {
    const { fixture, call } = await publicationFixture()
    const result = await readStats(statsArgs(), call)
    expect(result.stats.subscribers).toBe(1234)
    expect(publicationReadOutput.safeParse(result).success).toBe(true)
    expect(fixture.server.requests.map((request) => [request.host, request.url])).toEqual([
      ["substack.com", PROFILE_PATH],
      ["ann.substack.com", "/api/v1/publish-dashboard/summary"],
    ])
    for (const request of fixture.server.requests) expect(request.headers.cookie).toBe(FAKE_COOKIE_HEADER)
    expect((await fixture.state()).reads).toHaveLength(1)
  })

  test("a publication with its own domain is still asked on its subdomain, with the cookie", async () => {
    const profile = profileWith([ownMembership({}, { custom_domain: "www.ann.example" })])
    const { fixture, call } = await publicationFixture(profile)
    const result = await readStats(statsArgs({ publication: "www.ann.example" }), call)
    expect(result.publication.host).toBe("www.ann.example")
    expect(fixture.server.requests.map((request) => request.host)).toEqual(["substack.com", "ann.substack.com"])
    for (const request of fixture.server.requests) expect(request.headers.cookie).toBe(FAKE_COOKIE_HEADER)
  })

  test("a publication the account is not admin of costs the profile alone, as one read", async () => {
    const { fixture, call } = await publicationFixture(profileWith([ownMembership({ role: "writer" })]))
    const error = await readPublished(publishedArgs({ publication: "ann" }), call).catch((caught: unknown) => caught)
    expect((error as { code: string }).code).toBe("forbidden")
    expect(fixture.server.requests.map((request) => request.url)).toEqual([PROFILE_PATH])
    expect((await fixture.state()).reads).toHaveLength(1)
  })

  test("a bad publication costs no request and no read", async () => {
    const { fixture, call } = await publicationFixture()
    await readStats(statsArgs({ publication: "@ann" }), call).catch(() => undefined)
    expect(fixture.server.requests).toEqual([])
    expect((await fixture.state()).reads).toEqual([])
  })
})
