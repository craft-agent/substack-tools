import { afterEach, describe, expect, test } from "bun:test"
import { imageTree, type ImageTree } from "../images/images.tree.testing"
import { substackCall } from "../substack/call"
import { FAKE_COOKIE_HEADER, jsonReply, PROFILE_PATH, toolError } from "../substack/client.testing"
import { cookieVariable } from "../substack/cookies"
import { ownProfile } from "../substack/own-publication.testing"
import { cleanUpPaced, contextFor, ENV_PREFIX, pacedFixture, type PacedFixture } from "../substack/paced-call.testing"
import type { FakeReply, FakeRequest } from "../substack/transport.testing"
import { updateDraft } from "./update-send"
import { draftUpdateOutput } from "./update-schemas"
import { existingDraft, OLD_REVISION, updateArgs } from "./update.testing"

let tree: ImageTree | undefined

afterEach(async () => {
  await cleanUpPaced()
  await tree?.remove()
  tree = undefined
})

const DRAFT_PATH = "/api/v1/drafts/7"

/** A fixture whose fake Substack answers the profile, the draft and the change as `change` says. */
async function substackFixture(change: (request: FakeRequest) => FakeReply = (request) => jsonReply(changed(request))) {
  const fixture = await pacedFixture()
  const images = (tree = await imageTree())
  let current = existingDraft()
  fixture.respond((request) => {
    if (request.url === PROFILE_PATH) return jsonReply(ownProfile())
    if (request.method === "GET") return jsonReply(current)
    const reply = change(request)
    current = changed(request)
    return reply
  })
  const ctx = contextFor(fixture, {
    cwd: images.allowed,
    options: { upload_dirs: [images.allowed] },
    env: { [cookieVariable(ENV_PREFIX, "default")]: FAKE_COOKIE_HEADER, HOME: images.home },
  })
  return { fixture, call: substackCall(ctx, fixture.overrides), ctx }
}

/** The draft after the change `request` carries. */
function changed(request: FakeRequest): Record<string, unknown> {
  return existingDraft(JSON.parse(request.body) as Record<string, unknown>)
}

/** What the fake server saw, as method, host and path. */
function seen(fixture: PacedFixture): string[][] {
  return fixture.server.requests.map((request) => [request.method, request.host, request.url])
}

describe("changing a draft through the real client", () => {
  test("a change that goes through is one counted write: the profile, the draft, then the JSON PUT, with the cookie", async () => {
    const { fixture, ctx, call } = await substackFixture()
    const result = await updateDraft(updateArgs({ title: "New title", subtitle: "" }), ctx, call)
    expect(draftUpdateOutput.safeParse(result).success).toBe(true)
    expect(result.draft).toMatchObject({ id: 7, title: "New title", subtitle: null })
    expect(seen(fixture)).toEqual([
      ["GET", "substack.com", PROFILE_PATH],
      ["GET", "ann.substack.com", DRAFT_PATH],
      ["PUT", "ann.substack.com", DRAFT_PATH],
    ])
    for (const request of fixture.server.requests) expect(request.headers.cookie).toBe(FAKE_COOKIE_HEADER)
    const put = fixture.server.requests[2]
    expect(put?.headers["content-type"]).toStartWith("application/json")
    expect(JSON.parse(put!.body)).toEqual({ draft_title: "New title", draft_subtitle: "" })
    const state = await fixture.state()
    expect(state.writes).toHaveLength(1)
    expect(state.reads).toEqual([])
  })

  test("a revision that is stale is counted as a read and none of the writes, and nothing is sent", async () => {
    const { fixture, ctx, call } = await substackFixture()
    const error = await toolError(updateDraft(updateArgs({ revision: "0".repeat(OLD_REVISION.length) }), ctx, call))
    expect(error.code).toBe("stale")
    expect(error.details).toEqual({ reason: "revision" })
    expect(seen(fixture).map(([method]) => method)).toEqual(["GET", "GET"])
    const state = await fixture.state()
    expect(state.reads).toHaveLength(1)
    expect(state.writes).toEqual([])
  })

  test("a published draft is refused as a read too", async () => {
    const { fixture, ctx, call } = await substackFixture()
    fixture.respond((request) =>
      request.url === PROFILE_PATH ? jsonReply(ownProfile()) : jsonReply(existingDraft({ is_published: true })),
    )
    const error = await toolError(updateDraft(updateArgs(), ctx, call))
    expect(error.details).toEqual({ reason: "published" })
    const state = await fixture.state()
    expect([state.reads.length, state.writes.length]).toEqual([1, 0])
  })

  test("a change Substack refuses with a 400 is an upstream error, one counted write", async () => {
    const { fixture, ctx, call } = await substackFixture(() => jsonReply({ error: "no" }, { status: 400 }))
    const error = await toolError(updateDraft(updateArgs(), ctx, call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toMatchObject({ reason: "status", status: 400 })
    expect(seen(fixture).filter(([method]) => method === "PUT")).toHaveLength(1)
    expect((await fixture.state()).writes).toHaveLength(1)
  })

  test("a server error is uncertain, after one look at the draft and never a second PUT", async () => {
    const { fixture, ctx, call } = await substackFixture(() => jsonReply({ error: "boom" }, { status: 500 }))
    const error = await toolError(updateDraft(updateArgs(), ctx, call))
    expect(error.code).toBe("uncertain")
    expect(error.details).toMatchObject({
      reason: "status",
      status: 500,
      step: "update_draft",
      look: "applied",
      draft: 7,
    })
    expect(seen(fixture).map(([method, , url]) => `${method} ${url}`)).toEqual([
      `GET ${PROFILE_PATH}`,
      `GET ${DRAFT_PATH}`,
      `PUT ${DRAFT_PATH}`,
      `GET ${DRAFT_PATH}`,
    ])
    expect((await fixture.state()).writes).toHaveLength(1)
  })
})
