import { afterEach, describe, expect, test } from "bun:test"
import { substackCall } from "../substack/call"
import { FAKE_COOKIE_HEADER, jsonReply, PROFILE_PATH, toolError } from "../substack/client.testing"
import { cookieVariable } from "../substack/cookies"
import { ownProfile } from "../substack/own-publication.testing"
import { cleanUpPaced, contextFor, ENV_PREFIX, pacedFixture, type PacedFixture } from "../substack/paced-call.testing"
import type { FakeReply, FakeRequest } from "../substack/transport.testing"
import { prepublishReply } from "./drafts.testing"
import { resolvePublish } from "./publish-resolve"
import { draftPublishOutput } from "./publish-schemas"
import { publishDraft } from "./publish-send"
import { publishArgs, publishedPost, SUBSCRIBERS } from "./release.testing"
import { existingDraft, OLD_REVISION } from "./update.testing"

afterEach(cleanUpPaced)

const DRAFT_PATH = "/api/v1/drafts/7"
const PREPUBLISH_PATH = `${DRAFT_PATH}/prepublish`
const PUBLISH_PATH = `${DRAFT_PATH}/publish`
const SUMMARY_PATH = "/api/v1/publish-dashboard/summary"

/** What the fake Substack answers by path, unless a test replaces it: a draft that can be published, and its post. */
type Routes = Partial<Record<"draft" | "prepublish" | "publish", (request: FakeRequest) => FakeReply>>

/** A fixture whose fake Substack answers the profile, the draft, its checks, the summary and the publication. */
async function substackFixture(routes: Routes = {}) {
  const fixture = await pacedFixture()
  fixture.respond((request) => {
    if (request.url === PROFILE_PATH) return jsonReply(ownProfile())
    if (request.url === SUMMARY_PATH) return jsonReply({ totalEmail: SUBSCRIBERS })
    if (request.url === PREPUBLISH_PATH) return (routes.prepublish ?? (() => jsonReply(prepublishReply())))(request)
    if (request.url === PUBLISH_PATH) return (routes.publish ?? (() => jsonReply(publishedPost())))(request)
    return (routes.draft ?? (() => jsonReply(existingDraft())))(request)
  })
  const ctx = contextFor(fixture, { env: { [cookieVariable(ENV_PREFIX, "default")]: FAKE_COOKIE_HEADER } })
  return { fixture, call: substackCall(ctx, fixture.overrides), ctx }
}

/** What the fake server saw, as method and path. */
function seen(fixture: PacedFixture): string[] {
  return fixture.server.requests.map((request) => `${request.method} ${request.url}`)
}

describe("publishing a draft through the real client", () => {
  test("a publication is one counted write: the profile, the draft, its checks, then the JSON POST, with the cookie", async () => {
    const { fixture, ctx, call } = await substackFixture()
    const result = await publishDraft(publishArgs({ send_email: false }), ctx, call)
    expect(draftPublishOutput.safeParse(result).success).toBe(true)
    expect(result.post).toEqual({ id: 7, slug: "old-title-9137", url: "https://ann.substack.com/p/old-title-9137" })
    expect(seen(fixture)).toEqual([
      `GET ${PROFILE_PATH}`,
      `GET ${DRAFT_PATH}`,
      `GET ${PREPUBLISH_PATH}`,
      `POST ${PUBLISH_PATH}`,
    ])
    for (const request of fixture.server.requests) expect(request.headers.cookie).toBe(FAKE_COOKIE_HEADER)
    const post = fixture.server.requests[3]
    expect(post?.host).toBe("ann.substack.com")
    expect(post?.headers["content-type"]).toStartWith("application/json")
    expect(JSON.parse(post!.body)).toEqual({ send: false, share_automatically: false })
    const state = await fixture.state()
    expect(state.writes).toHaveLength(1)
    expect(state.reads).toEqual([])
  })

  test("a revision that is stale is counted as a read and none of the writes, and nothing is sent", async () => {
    const { fixture, ctx, call } = await substackFixture()
    const error = await toolError(publishDraft(publishArgs({ revision: "0".repeat(OLD_REVISION.length) }), ctx, call))
    expect(error.code).toBe("stale")
    expect(seen(fixture).map((line) => line.split(" ")[0])).toEqual(["GET", "GET"])
    const state = await fixture.state()
    expect(state.reads).toHaveLength(1)
    expect(state.writes).toEqual([])
  })

  test("a check that names an error is a read too, after the three reads and no POST", async () => {
    const { fixture, ctx, call } = await substackFixture({
      prepublish: () => jsonReply(prepublishReply({ errors: [{ identifier: "missing_title" }] })),
    })
    const error = await toolError(publishDraft(publishArgs(), ctx, call))
    expect(error.details).toEqual({ reason: "prepublish", errors: ["missing_title"] })
    expect(seen(fixture)).toEqual([`GET ${PROFILE_PATH}`, `GET ${DRAFT_PATH}`, `GET ${PREPUBLISH_PATH}`])
    const state = await fixture.state()
    expect([state.reads.length, state.writes.length]).toEqual([1, 0])
  })

  test("a publication Substack refuses with a 400 is an upstream error, one counted write", async () => {
    const { fixture, ctx, call } = await substackFixture({ publish: () => jsonReply({ error: "no" }, { status: 400 }) })
    const error = await toolError(publishDraft(publishArgs(), ctx, call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toMatchObject({ reason: "status", status: 400 })
    expect(seen(fixture).filter((line) => line.startsWith("POST"))).toHaveLength(1)
    expect((await fixture.state()).writes).toHaveLength(1)
  })

  test("a server error is uncertain, after one look at the draft and never a second POST", async () => {
    const { fixture, ctx, call } = await substackFixture({
      publish: () => jsonReply({ error: "boom" }, { status: 500 }),
    })
    const error = await toolError(publishDraft(publishArgs(), ctx, call))
    expect(error.code).toBe("uncertain")
    expect(error.details).toMatchObject({
      reason: "status",
      status: 500,
      step: "publish",
      look: "unpublished",
      draft: 7,
    })
    expect(seen(fixture)).toEqual([
      `GET ${PROFILE_PATH}`,
      `GET ${DRAFT_PATH}`,
      `GET ${PREPUBLISH_PATH}`,
      `POST ${PUBLISH_PATH}`,
      `GET ${DRAFT_PATH}`,
    ])
    expect((await fixture.state()).writes).toHaveLength(1)
  })

  test("a reply that is not JSON is uncertain too, with one POST", async () => {
    const { fixture, ctx, call } = await substackFixture({ publish: () => ({ body: "<html>", headers: {} }) })
    const error = await toolError(publishDraft(publishArgs(), ctx, call))
    expect(error.code).toBe("uncertain")
    expect(seen(fixture).filter((line) => line.startsWith("POST"))).toHaveLength(1)
  })
})

describe("the description of a publication through the real client", () => {
  test("is one counted read, with the summary when it emails and without it when it does not", async () => {
    const { fixture, ctx, call } = await substackFixture()
    const emailing = await resolvePublish(publishArgs(), ctx, call)
    expect(emailing.emailSubscribers).toBe(SUBSCRIBERS)
    expect(seen(fixture)).toEqual([`GET ${PROFILE_PATH}`, `GET ${DRAFT_PATH}`, `GET ${SUMMARY_PATH}`])
    const quiet = await resolvePublish(publishArgs({ send_email: false }), ctx, call)
    expect(quiet.emailSubscribers).toBeNull()
    expect(seen(fixture).slice(3)).toEqual([`GET ${PROFILE_PATH}`, `GET ${DRAFT_PATH}`])
    const state = await fixture.state()
    expect([state.reads.length, state.writes.length]).toEqual([2, 0])
  })
})
