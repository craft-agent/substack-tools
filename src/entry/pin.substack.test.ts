import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import * as https from "node:https"
import type { ToolSpec } from "../core"
import { substackDraftPublish } from "../core/drafts/publish"
import { publishArgs, scheduleArgs, SUBSCRIBERS } from "../core/drafts/release.testing"
import { substackDraftSchedule } from "../core/drafts/schedule"
import { existingDraft } from "../core/drafts/update.testing"
import { jsonReply, PROFILE_PATH } from "../core/substack/client.testing"
import { ownProfile } from "../core/substack/own-publication.testing"
import { cleanUpPaced, contextFor, pacedFixture, type PacedFixture } from "../core/substack/paced-call.testing"
import type { FakeRequest } from "../core/substack/transport.testing"
import { ALL_TOOLS } from "../tools"
import { approvalOf } from "./pin"

const DRAFT_PATH = "/api/v1/drafts/7"
const SUMMARY_PATH = "/api/v1/publish-dashboard/summary"

/** A time within a year of the fixture's clock. */
const AT = "2026-12-20T10:00:00+02:00"

describe("a tool that needs its description", () => {
  let fixture: PacedFixture
  let transport: { mockRestore(): void }

  // A spec takes no connection of its own, so the fake stands in for the one the transport opens by default.
  beforeEach(async () => {
    fixture = await pacedFixture()
    const spy = spyOn(https, "request").mockImplementation(fixture.server.connect)
    transport = spy
    // Without this a runtime that does not pass the spy on would reach Substack.
    expect<unknown>(https.request).toBe(spy)
  })

  afterEach(async () => {
    transport.mockRestore()
    await cleanUpPaced()
  })

  /** One call of each tool that needs its description. */
  const CALLS: [string, ToolSpec, object][] = [
    ["a publication", substackDraftPublish, publishArgs()],
    ["a schedule", substackDraftSchedule, scheduleArgs({ at: AT })],
  ]

  function healthy(request: FakeRequest) {
    if (request.url === PROFILE_PATH) return jsonReply(ownProfile())
    if (request.url === DRAFT_PATH) return jsonReply(existingDraft())
    if (request.url === SUMMARY_PATH) return jsonReply({ totalEmail: SUBSCRIBERS })
    return jsonReply({ error: "unexpected" }, { status: 404 })
  }

  const methods = () => fixture.server.requests.map(({ method }) => method)

  test("is one of these", () => {
    const needing = ALL_TOOLS.filter((spec) => spec.needsDescription).map(({ id }) => id)
    expect(CALLS.map(([, { id }]) => id).sort()).toEqual(needing.sort())
  })

  test.each(CALLS)("is described and pinned while Substack answers: %s", async (_what, spec, args) => {
    fixture.respond(healthy)
    const approval = await approvalOf(spec, args, contextFor(fixture))
    expect(approval.refused).toBeUndefined()
    expect(approval.description).toBeDefined()
    expect(approval.pin).toBeString()
    expect(methods()).toEqual(["GET", "GET", "GET"])
  })

  test.each(CALLS)("is refused while Substack cannot be read, and no one is asked: %s", async (_what, spec, args) => {
    fixture.respond(() => jsonReply({ error: "boom" }, { status: 500 }))
    const approval = await approvalOf(spec, args, contextFor(fixture))
    expect(approval.refused?.code).toBe("upstream_error")
    expect(approval.resources).toBeUndefined()
    expect(methods()).toEqual(["GET"])
  })
})
