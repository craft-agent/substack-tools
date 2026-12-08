import { afterEach, describe, expect, test } from "bun:test"
import { substackCall } from "../substack/call"
import { FAKE_COOKIE_HEADER, jsonReply, PROFILE_PATH } from "../substack/client.testing"
import { ownMembership, ownProfile, profileWith } from "../substack/own-publication.testing"
import { cleanUpPaced, contextFor, pacedFixture } from "../substack/paced-call.testing"
import { draftItem, draftsReply, listArgs, prepublishArgs, prepublishReply } from "./drafts.testing"
import { readDrafts } from "./list"
import { readPrepublish } from "./prepublish"
import { draftReadOutput } from "./schemas"

afterEach(cleanUpPaced)

/** A fixture whose server answers the profile with `profile`, the drafts and the checks, and a call over it. */
async function draftsFixture(profile: unknown = ownProfile()) {
  const fixture = await pacedFixture()
  fixture.respond((request) => {
    if (request.url === PROFILE_PATH) return jsonReply(profile)
    if (request.url.startsWith("/api/v1/drafts/")) return jsonReply(prepublishReply())
    return jsonReply(draftsReply([draftItem(4), draftItem(3)]))
  })
  return { fixture, call: substackCall(contextFor(fixture), fixture.overrides) }
}

describe("the drafts reads through the real client", () => {
  test("`list` asks the profile on substack.com and the page on the subdomain, with the cookie, as one read", async () => {
    const { fixture, call } = await draftsFixture()
    const result = await readDrafts(listArgs(), call)
    expect(result.drafts.map((draft) => draft.id)).toEqual([4, 3])
    expect(draftReadOutput.safeParse(result).success).toBe(true)
    expect(fixture.server.requests.map((request) => [request.method, request.host, request.url])).toEqual([
      ["GET", "substack.com", PROFILE_PATH],
      ["GET", "ann.substack.com", "/api/v1/drafts?filter=draft&offset=0&limit=20"],
    ])
    for (const request of fixture.server.requests) expect(request.headers.cookie).toBe(FAKE_COOKIE_HEADER)
    expect((await fixture.state()).reads).toHaveLength(1)
  })

  test("`prepublish` asks the profile and the checks, with the cookie, as one read", async () => {
    const { fixture, call } = await draftsFixture()
    const result = await readPrepublish(prepublishArgs({ draft: "007" }), call)
    expect(result.suggestions).toEqual([{ identifier: "add_subtitle", details: {} }])
    expect(draftReadOutput.safeParse(result).success).toBe(true)
    expect(fixture.server.requests.map((request) => [request.method, request.host, request.url])).toEqual([
      ["GET", "substack.com", PROFILE_PATH],
      ["GET", "ann.substack.com", "/api/v1/drafts/7/prepublish"],
    ])
    for (const request of fixture.server.requests) expect(request.headers.cookie).toBe(FAKE_COOKIE_HEADER)
    expect((await fixture.state()).reads).toHaveLength(1)
  })

  test("a publication with its own domain is still asked on its subdomain, with the cookie", async () => {
    const profile = profileWith([ownMembership({}, { custom_domain: "www.ann.example" })])
    const { fixture, call } = await draftsFixture(profile)
    const result = await readDrafts(listArgs({ publication: "www.ann.example" }), call)
    expect(result.publication.host).toBe("www.ann.example")
    expect(result.drafts[0]!.edit_url).toBe("https://ann.substack.com/publish/post/4")
    expect(fixture.server.requests.map((request) => request.host)).toEqual(["substack.com", "ann.substack.com"])
    for (const request of fixture.server.requests) expect(request.headers.cookie).toBe(FAKE_COOKIE_HEADER)
  })

  test("a publication the account is not admin of costs the profile alone, as one read", async () => {
    const { fixture, call } = await draftsFixture(profileWith([ownMembership({ role: "writer" })]))
    const error = await readDrafts(listArgs({ publication: "ann" }), call).catch((caught: unknown) => caught)
    expect((error as { code: string }).code).toBe("forbidden")
    expect(fixture.server.requests.map((request) => request.url)).toEqual([PROFILE_PATH])
    expect((await fixture.state()).reads).toHaveLength(1)
  })

  test("a bad publication or draft costs no request and no read", async () => {
    const { fixture, call } = await draftsFixture()
    await readDrafts(listArgs({ publication: "@ann" }), call).catch(() => undefined)
    await readPrepublish(prepublishArgs({ draft: "abc" }), call).catch(() => undefined)
    expect(fixture.server.requests).toEqual([])
    expect((await fixture.state()).reads).toEqual([])
  })
})
