import { afterEach, describe, expect, test } from "bun:test"
import { imageTree, type ImageTree } from "../images/images.tree.testing"
import { pngBytes } from "../images/images.testing"
import { substackCall } from "../substack/call"
import { FAKE_COOKIE_HEADER, jsonReply, PROFILE_PATH, toolError } from "../substack/client.testing"
import { cookieVariable } from "../substack/cookies"
import { ownProfile } from "../substack/own-publication.testing"
import { cleanUpPaced, contextFor, ENV_PREFIX, pacedFixture, type PacedFixture } from "../substack/paced-call.testing"
import type { FakeReply, FakeRequest } from "../substack/transport.testing"
import { createDraft } from "./create-send"
import { CREATED_ID, TITLE, createArgs, createdDraft, imageUrl } from "./create.testing"
import { draftsReply } from "./drafts.testing"
import { draftCreateOutput } from "./write-schemas"

let tree: ImageTree | undefined

afterEach(async () => {
  await cleanUpPaced()
  await tree?.remove()
  tree = undefined
})

/** A fixture whose fake Substack answers the profile, an upload and the drafts listing, and the draft's creation as `draft` says. */
async function substackFixture(draft: (request: FakeRequest) => FakeReply = () => jsonReply(createdDraft())) {
  const fixture = await pacedFixture()
  const images = (tree = await imageTree())
  fixture.respond((request) => {
    if (request.url === PROFILE_PATH) return jsonReply(ownProfile())
    if (request.method === "GET") {
      return jsonReply(draftsReply([createdDraft({ draft_created_at: new Date(fixture.clock.now()).toISOString() })]))
    }
    if (request.url === "/api/v1/image") return jsonReply({ url: imageUrl(1) })
    return draft(request)
  })
  const ctx = contextFor(fixture, {
    cwd: images.allowed,
    options: { upload_dirs: [images.allowed] },
    env: { [cookieVariable(ENV_PREFIX, "default")]: FAKE_COOKIE_HEADER, HOME: images.home },
  })
  return { fixture, images, call: substackCall(ctx, fixture.overrides), ctx }
}

/** What the fake server saw, as method, host and path. */
function seen(fixture: PacedFixture): string[][] {
  return fixture.server.requests.map((request) => [request.method, request.host, request.url])
}

describe("creating a draft through the real client", () => {
  test("one create with one image is one counted write: the form upload, then the JSON post, with the cookie", async () => {
    const { fixture, images, ctx, call } = await substackFixture()
    const path = await images.put(images.allowed, "a.png", pngBytes(3, 4))
    const result = await createDraft(createArgs({ markdown: `![a](${path})` }), ctx, call)
    expect(draftCreateOutput.safeParse(result).success).toBe(true)
    expect(result.images).toBe(1)
    expect(result.draft.id).toBe(CREATED_ID)
    expect(seen(fixture)).toEqual([
      ["GET", "substack.com", PROFILE_PATH],
      ["POST", "ann.substack.com", "/api/v1/image"],
      ["POST", "ann.substack.com", "/api/v1/drafts"],
    ])
    for (const request of fixture.server.requests) expect(request.headers.cookie).toBe(FAKE_COOKIE_HEADER)
    const [, upload, post] = fixture.server.requests
    expect(upload?.headers["content-type"]).toStartWith("application/x-www-form-urlencoded")
    expect(post?.headers["content-type"]).toStartWith("application/json")
    expect(JSON.parse(post!.body)).toMatchObject({ draft_title: TITLE, audience: "everyone" })
    const state = await fixture.state()
    expect(state.writes).toHaveLength(1)
    expect(state.reads).toEqual([])
  })

  test("a draft Substack refuses with a 400 is an upstream error", async () => {
    const { fixture, ctx, call } = await substackFixture(() => jsonReply({ error: "no" }, { status: 400 }))
    const error = await toolError(createDraft(createArgs(), ctx, call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toMatchObject({ reason: "status", status: 400 })
    expect(seen(fixture).filter(([method]) => method === "POST")).toHaveLength(1)
  })

  test("a server error is uncertain, after one look at the drafts and never a second post", async () => {
    const { fixture, ctx, call } = await substackFixture(() => jsonReply({ error: "boom" }, { status: 500 }))
    const error = await toolError(createDraft(createArgs(), ctx, call))
    expect(error.code).toBe("uncertain")
    expect(error.details).toMatchObject({ reason: "status", status: 500, look: "found", draft: CREATED_ID })
    expect(seen(fixture).map(([method, , url]) => `${method} ${url}`)).toEqual([
      `GET ${PROFILE_PATH}`,
      "POST /api/v1/drafts",
      "GET /api/v1/drafts?filter=draft&offset=0&limit=10",
    ])
    expect((await fixture.state()).writes).toHaveLength(1)
  })
})
