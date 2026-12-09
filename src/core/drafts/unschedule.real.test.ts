import { afterEach, describe, expect, test } from "bun:test"
import { substackCall } from "../substack/call"
import { FAKE_COOKIE_HEADER, jsonReply, PROFILE_PATH, toolError } from "../substack/client.testing"
import { cookieVariable } from "../substack/cookies"
import { ownProfile } from "../substack/own-publication.testing"
import { cleanUpPaced, contextFor, ENV_PREFIX, pacedFixture } from "../substack/paced-call.testing"
import type { FakeReply, FakeRequest } from "../substack/transport.testing"
import { SCHEDULED_AT, SCHEDULED_REVISION, seen, unscheduleArgs } from "./release.testing"
import { resolveUnschedule } from "./unschedule-resolve"
import { draftUnscheduleOutput } from "./unschedule-schemas"
import { unscheduleDraft } from "./unschedule-send"
import { existingDraft, OLD_REVISION, scheduledDraft } from "./update.testing"

afterEach(cleanUpPaced)

const DRAFT_PATH = "/api/v1/drafts/7"
const UNSCHEDULE_PATH = `${DRAFT_PATH}/scheduled_release`

/** What the fake Substack answers by path, unless a test replaces it. */
type Routes = {
  /** The draft; scheduled until the cancellation was sent, and not after it, by default. */
  draft?: (request: FakeRequest) => FakeReply
  /** The reply to the cancellation; an empty one by default. */
  unschedule?: (request: FakeRequest) => FakeReply
}

/** A fixture whose fake Substack answers the profile, the draft and the cancellation. */
async function substackFixture(routes: Routes = {}) {
  const fixture = await pacedFixture()
  let cancelled = false
  fixture.respond((request) => {
    if (request.url === PROFILE_PATH) return jsonReply(ownProfile())
    if (request.url === UNSCHEDULE_PATH) {
      cancelled = true
      return (routes.unschedule ?? (() => ({})))(request)
    }
    return (routes.draft ?? (() => jsonReply(cancelled ? existingDraft() : scheduledDraft(SCHEDULED_AT))))(request)
  })
  const ctx = contextFor(fixture, { env: { [cookieVariable(ENV_PREFIX, "default")]: FAKE_COOKIE_HEADER } })
  return { fixture, call: substackCall(ctx, fixture.overrides), ctx }
}

describe("cancelling a release through the real client", () => {
  test("is one counted write: the profile, the draft, the DELETE with no body and no content type, then the draft, with the cookie", async () => {
    const { fixture, ctx, call } = await substackFixture()
    const result = await unscheduleDraft(unscheduleArgs(), ctx, call)
    expect(draftUnscheduleOutput.safeParse(result).success).toBe(true)
    expect(result).toMatchObject({ cancelled: [SCHEDULED_AT], shown: "cancelled" })
    expect(seen(fixture)).toEqual([
      `GET ${PROFILE_PATH}`,
      `GET ${DRAFT_PATH}`,
      `DELETE ${UNSCHEDULE_PATH}`,
      `GET ${DRAFT_PATH}`,
    ])
    for (const request of fixture.server.requests) expect(request.headers.cookie).toBe(FAKE_COOKIE_HEADER)
    const write = fixture.server.requests[2]
    expect(write?.host).toBe("ann.substack.com")
    expect(write?.body).toBe("")
    expect(write?.headers["content-type"]).toBeUndefined()
    const state = await fixture.state()
    expect(state.writes).toHaveLength(1)
    expect(state.reads).toEqual([])
  })

  test("a reply with a JSON body is a success too", async () => {
    const { ctx, call } = await substackFixture({ unschedule: () => jsonReply({ ok: true }) })
    expect((await unscheduleDraft(unscheduleArgs(), ctx, call)).shown).toBe("cancelled")
  })

  test("a draft that still shows its release after is `still_scheduled`, and the write is counted once", async () => {
    const { fixture, ctx, call } = await substackFixture({ draft: () => jsonReply(scheduledDraft(SCHEDULED_AT)) })
    expect((await unscheduleDraft(unscheduleArgs(), ctx, call)).shown).toBe("still_scheduled")
    expect((await fixture.state()).writes).toHaveLength(1)
  })

  test("a draft with no release is counted as a read and none of the writes, and nothing is sent", async () => {
    const { fixture, ctx, call } = await substackFixture({ draft: () => jsonReply(existingDraft()) })
    const error = await toolError(unscheduleDraft(unscheduleArgs({ revision: OLD_REVISION }), ctx, call))
    expect(error.details).toEqual({ reason: "not_scheduled" })
    expect(seen(fixture)).toEqual([`GET ${PROFILE_PATH}`, `GET ${DRAFT_PATH}`])
    const state = await fixture.state()
    expect([state.reads.length, state.writes.length]).toEqual([1, 0])
  })

  test("a revision that is stale is counted as a read and none of the writes, and nothing is sent", async () => {
    const { fixture, ctx, call } = await substackFixture()
    const error = await toolError(
      unscheduleDraft(unscheduleArgs({ revision: "0".repeat(SCHEDULED_REVISION.length) }), ctx, call),
    )
    expect(error.code).toBe("stale")
    expect(seen(fixture).map((line) => line.split(" ")[0])).toEqual(["GET", "GET"])
    const state = await fixture.state()
    expect([state.reads.length, state.writes.length]).toEqual([1, 0])
  })

  test("a cancellation Substack refuses with a 400 is an upstream error, one counted write", async () => {
    const { fixture, ctx, call } = await substackFixture({
      unschedule: () => jsonReply({ error: "no" }, { status: 400 }),
    })
    const error = await toolError(unscheduleDraft(unscheduleArgs(), ctx, call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toMatchObject({ reason: "status", status: 400 })
    expect(seen(fixture).filter((line) => line.startsWith("DELETE"))).toHaveLength(1)
    expect((await fixture.state()).writes).toHaveLength(1)
  })

  test("a server error is uncertain, after one look at the draft and never a second DELETE", async () => {
    const { fixture, ctx, call } = await substackFixture({
      unschedule: () => jsonReply({ error: "boom" }, { status: 500 }),
    })
    const error = await toolError(unscheduleDraft(unscheduleArgs(), ctx, call))
    expect(error.code).toBe("uncertain")
    expect(error.details).toMatchObject({
      reason: "status",
      status: 500,
      step: "unschedule",
      look: "cancelled",
      draft: 7,
    })
    expect(seen(fixture)).toEqual([
      `GET ${PROFILE_PATH}`,
      `GET ${DRAFT_PATH}`,
      `DELETE ${UNSCHEDULE_PATH}`,
      `GET ${DRAFT_PATH}`,
    ])
    expect((await fixture.state()).writes).toHaveLength(1)
  })

  test("a reply that is not JSON is uncertain too, with one DELETE", async () => {
    const { fixture, ctx, call } = await substackFixture({ unschedule: () => ({ body: "<html>", headers: {} }) })
    const error = await toolError(unscheduleDraft(unscheduleArgs(), ctx, call))
    expect(error.code).toBe("uncertain")
    expect(seen(fixture).filter((line) => line.startsWith("DELETE"))).toHaveLength(1)
  })
})

describe("the description of a cancellation through the real client", () => {
  test("is one counted read of the profile and the draft, and sends nothing", async () => {
    const { fixture, ctx, call } = await substackFixture()
    const resolution = await resolveUnschedule(unscheduleArgs(), ctx, call)
    expect(resolution.state.scheduled).toEqual([SCHEDULED_AT])
    expect(seen(fixture)).toEqual([`GET ${PROFILE_PATH}`, `GET ${DRAFT_PATH}`])
    const state = await fixture.state()
    expect([state.reads.length, state.writes.length]).toEqual([1, 0])
  })
})
