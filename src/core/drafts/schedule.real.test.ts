import { afterEach, describe, expect, test } from "bun:test"
import { substackCall } from "../substack/call"
import { FAKE_COOKIE_HEADER, jsonReply, PROFILE_PATH, toolError } from "../substack/client.testing"
import { cookieVariable } from "../substack/cookies"
import { ownProfile } from "../substack/own-publication.testing"
import { cleanUpPaced, contextFor, ENV_PREFIX, pacedFixture } from "../substack/paced-call.testing"
import type { FakeReply, FakeRequest } from "../substack/transport.testing"
import { SCHEDULED_AT, scheduleArgs, seen, SUBSCRIBERS } from "./release.testing"
import { draftRevision } from "./revision"
import { resolveSchedule } from "./schedule-resolve"
import { draftScheduleOutput } from "./schedule-schemas"
import { scheduleDraft } from "./schedule-send"
import { existingDraft, OLD_REVISION, scheduledDraft } from "./update.testing"

afterEach(cleanUpPaced)

const DRAFT_PATH = "/api/v1/drafts/7"
const SCHEDULE_PATH = `${DRAFT_PATH}/scheduled_release`
const SUMMARY_PATH = "/api/v1/publish-dashboard/summary"

/** The time the tests ask for, some days after the fixture's clock, and what the request that makes the release carries. */
const REAL_AT = "2026-12-20T10:00:00+02:00"
const REAL_TRIGGER = "2026-12-20T08:00:00+00:00"

/** What the fake Substack answers by path (and, for the draft, by method), unless a test replaces it. */
type Routes = {
  /** The draft; not scheduled until the release was made, and then scheduled with the email setting last set, by default. */
  draft?: (request: FakeRequest) => FakeReply
  /** The reply to the request that sets the email setting; the draft as it is by default. */
  setEmail?: (request: FakeRequest) => FakeReply
  /** The reply to the request that makes the release; an empty one by default. */
  schedule?: (request: FakeRequest) => FakeReply
}

/** A fixture whose fake Substack answers the profile, the draft, its email setting, the release and the summary. */
async function substackFixture(routes: Routes = {}) {
  const fixture = await pacedFixture()
  let email = true
  let released = false
  fixture.respond((request) => {
    if (request.url === PROFILE_PATH) return jsonReply(ownProfile())
    if (request.url === SUMMARY_PATH) return jsonReply({ totalEmail: SUBSCRIBERS })
    if (request.url === SCHEDULE_PATH) {
      released = true
      return (routes.schedule ?? (() => ({})))(request)
    }
    if (request.method === "PUT") {
      email = (JSON.parse(request.body) as { should_send_email: boolean }).should_send_email
      return (routes.setEmail ?? (() => jsonReply(existingDraft({ should_send_email: email }))))(request)
    }
    const shown = released ? scheduledDraft(SCHEDULED_AT, { should_send_email: email }) : existingDraft()
    return (routes.draft ?? (() => jsonReply(shown)))(request)
  })
  const ctx = contextFor(fixture, { env: { [cookieVariable(ENV_PREFIX, "default")]: FAKE_COOKIE_HEADER } })
  return { fixture, call: substackCall(ctx, fixture.overrides), ctx }
}

/** The tool's arguments for `parts`, for a time within a year of the real fixture's clock. */
function args(parts: Record<string, unknown> = {}) {
  return scheduleArgs({ at: REAL_AT, ...parts })
}

describe("scheduling a draft through the real client", () => {
  test("is one counted write: the profile, the draft, the PUT, the POST, then the draft, with the cookie", async () => {
    const { fixture, ctx, call } = await substackFixture()
    const result = await scheduleDraft(args({ send_email: false }), ctx, call)
    expect(draftScheduleOutput.safeParse(result).success).toBe(true)
    expect(result).toMatchObject({ at: "2026-12-20T08:00:00.000Z", email_requested: false, shown: "as_asked" })
    expect(seen(fixture)).toEqual([
      `GET ${PROFILE_PATH}`,
      `GET ${DRAFT_PATH}`,
      `PUT ${DRAFT_PATH}`,
      `POST ${SCHEDULE_PATH}`,
      `GET ${DRAFT_PATH}`,
    ])
    for (const request of fixture.server.requests) expect(request.headers.cookie).toBe(FAKE_COOKIE_HEADER)
    const [put, post] = fixture.server.requests.slice(2, 4)
    expect(put?.host).toBe("ann.substack.com")
    expect(put?.headers["content-type"]).toStartWith("application/json")
    expect(JSON.parse(put!.body)).toEqual({ should_send_email: false })
    expect(post?.host).toBe("ann.substack.com")
    expect(post?.headers["content-type"]).toStartWith("application/json")
    expect(JSON.parse(post!.body)).toEqual({ trigger_at: REAL_TRIGGER })
    const state = await fixture.state()
    expect(state.writes).toHaveLength(1)
    expect(state.reads).toEqual([])
  })

  test("with the setting as asked it is the POST alone, and still one counted write", async () => {
    const { fixture, ctx, call } = await substackFixture()
    expect((await scheduleDraft(args(), ctx, call)).shown).toBe("as_asked")
    expect(seen(fixture)).toEqual([
      `GET ${PROFILE_PATH}`,
      `GET ${DRAFT_PATH}`,
      `POST ${SCHEDULE_PATH}`,
      `GET ${DRAFT_PATH}`,
    ])
    expect((await fixture.state()).writes).toHaveLength(1)
  })

  test("a draft that is scheduled already is counted as a read and none of the writes, and nothing is sent", async () => {
    const draft = scheduledDraft(SCHEDULED_AT)
    const { fixture, ctx, call } = await substackFixture({ draft: () => jsonReply(draft) })
    const error = await toolError(scheduleDraft(args({ revision: draftRevision(draft) }), ctx, call))
    expect(error.details).toEqual({ reason: "scheduled" })
    expect(seen(fixture)).toEqual([`GET ${PROFILE_PATH}`, `GET ${DRAFT_PATH}`])
    const state = await fixture.state()
    expect([state.reads.length, state.writes.length]).toEqual([1, 0])
  })

  test("a revision that is stale is counted as a read and none of the writes, and nothing is sent", async () => {
    const { fixture, ctx, call } = await substackFixture()
    const error = await toolError(scheduleDraft(args({ revision: "0".repeat(OLD_REVISION.length) }), ctx, call))
    expect(error.code).toBe("stale")
    expect(seen(fixture).map((line) => line.split(" ")[0])).toEqual(["GET", "GET"])
    const state = await fixture.state()
    expect([state.reads.length, state.writes.length]).toEqual([1, 0])
  })

  test("a setting Substack refuses to change is an upstream error, one counted write and no release", async () => {
    const { fixture, ctx, call } = await substackFixture({
      setEmail: () => jsonReply({ error: "no" }, { status: 400 }),
    })
    const error = await toolError(scheduleDraft(args({ send_email: false }), ctx, call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toMatchObject({ reason: "status", status: 400 })
    expect(seen(fixture).some((line) => line.startsWith("POST"))).toBe(false)
    expect((await fixture.state()).writes).toHaveLength(1)
  })

  test("a release Substack refuses with a 400 after the setting was changed says so, in one counted write", async () => {
    const { fixture, ctx, call } = await substackFixture({
      schedule: () => jsonReply({ error: "no" }, { status: 400 }),
    })
    const error = await toolError(scheduleDraft(args({ send_email: false }), ctx, call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toMatchObject({ reason: "status", status: 400, email_setting_changed: true })
    expect(error.message).toContain("email setting was changed to off")
    expect(seen(fixture).filter((line) => line.startsWith("POST"))).toHaveLength(1)
    expect((await fixture.state()).writes).toHaveLength(1)
  })

  test("a release Substack wants the person confirmed for is unauthenticated, says the setting changed and asks nothing more", async () => {
    const { fixture, ctx, call } = await substackFixture({
      schedule: () =>
        jsonReply({ error: "Please sign out and sign in again.", type: "reauthentication_required" }, { status: 403 }),
    })
    const error = await toolError(scheduleDraft(args({ send_email: false }), ctx, call))
    expect(error.code).toBe("unauthenticated")
    expect(error.details).toMatchObject({
      reason: "reauthentication",
      status: 403,
      step: "schedule",
      email_setting_changed: true,
      account: "default",
      recovery_command: expect.stringContaining(" confirm --account default --state-dir "),
    })
    const confirmation = error.message.indexOf("Substack asks the person to confirm that it is them")
    const setting = error.message.indexOf("email setting was changed to off")
    const recovery = error.message.indexOf("types there the code Substack sends them")
    expect(confirmation).toBeGreaterThanOrEqual(0)
    expect(setting).toBeGreaterThan(confirmation)
    expect(recovery).toBeGreaterThan(setting)
    expect(seen(fixture)).toEqual([
      `GET ${PROFILE_PATH}`,
      `GET ${DRAFT_PATH}`,
      `PUT ${DRAFT_PATH}`,
      `POST ${SCHEDULE_PATH}`,
    ])
  })

  test("a server error on the release is uncertain, after one look at the draft and never a second POST", async () => {
    const { fixture, ctx, call } = await substackFixture({
      schedule: () => jsonReply({ error: "boom" }, { status: 500 }),
    })
    const error = await toolError(scheduleDraft(args(), ctx, call))
    expect(error.code).toBe("uncertain")
    expect(error.details).toMatchObject({
      reason: "status",
      status: 500,
      step: "schedule",
      look: "scheduled",
      draft: 7,
      emails_on_release: true,
    })
    expect(seen(fixture)).toEqual([
      `GET ${PROFILE_PATH}`,
      `GET ${DRAFT_PATH}`,
      `POST ${SCHEDULE_PATH}`,
      `GET ${DRAFT_PATH}`,
    ])
    expect((await fixture.state()).writes).toHaveLength(1)
  })

  test("a server error on the setting is uncertain, with no POST at all", async () => {
    const { fixture, ctx, call } = await substackFixture({
      setEmail: () => jsonReply({ error: "boom" }, { status: 500 }),
    })
    const error = await toolError(scheduleDraft(args({ send_email: false }), ctx, call))
    expect(error.code).toBe("uncertain")
    expect(error.details).toMatchObject({ step: "set_email", look: "not_scheduled", emails_on_release: true })
    expect(seen(fixture).some((line) => line.startsWith("POST"))).toBe(false)
  })

  test("a reply that is not JSON is uncertain too, with one POST", async () => {
    const { fixture, ctx, call } = await substackFixture({ schedule: () => ({ body: "<html>", headers: {} }) })
    const error = await toolError(scheduleDraft(args(), ctx, call))
    expect(error.code).toBe("uncertain")
    expect(seen(fixture).filter((line) => line.startsWith("POST"))).toHaveLength(1)
  })
})

describe("the description of a schedule through the real client", () => {
  test("is one counted read, with the summary when it emails and without it when it does not", async () => {
    const { fixture, ctx, call } = await substackFixture()
    const emailing = await resolveSchedule(args(), ctx, call)
    expect(emailing.emailSubscribers).toBe(SUBSCRIBERS)
    expect(seen(fixture)).toEqual([`GET ${PROFILE_PATH}`, `GET ${DRAFT_PATH}`, `GET ${SUMMARY_PATH}`])
    const quiet = await resolveSchedule(args({ send_email: false }), ctx, call)
    expect(quiet.emailSubscribers).toBeNull()
    expect(seen(fixture).slice(3)).toEqual([`GET ${PROFILE_PATH}`, `GET ${DRAFT_PATH}`])
    const state = await fixture.state()
    expect([state.reads.length, state.writes.length]).toEqual([2, 0])
  })
})
