import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { grantCheck, type GrantContext } from "../grant/guard"
import type { Grant } from "../grant/model"
import { addGrant } from "../grant/store"
import { CLOCK_START } from "../substack/client.testing"
import { idOf, ledgerOf, ledgerStep, leftover } from "../substack/outbox.testing"
import { cleanUpPaced, contextFor, pacedFixture, type PacedFixture } from "../substack/paced-call.testing"
import { iso, MINUTE_MS, tempStateDir } from "../substack/pacing.testing"
import { invoke, type ToolContext } from "../tool"
import { scheduleArgs } from "./release.testing"
import { substackDraftSchedule } from "./schedule"
import { DRAFT_SCHEDULE_ID } from "./schedule-schemas"
import { DRAFT_PUBLISH_ID } from "./publish-schemas"
import { DRAFT_ID } from "./update.testing"

const KEY = Buffer.alloc(32, 7)
const NOT_COVERED = { code: "forbidden" }

/** A time within a year of the clock this fixture stands at. */
const FUTURE_AT = "2026-12-20T10:00:00+02:00"

let fixture: PacedFixture
let grants: GrantContext
let ctx: ToolContext

beforeEach(async () => {
  fixture = await pacedFixture()
  grants = { unattended: true, dir: join(await tempStateDir(), "grants"), key: KEY, now: () => new Date(CLOCK_START) }
  ctx = contextFor(fixture, { grants })
})

afterEach(cleanUpPaced)

/** A grant of the schedule tool for any target, with `bounds`. */
function grant(bounds: Grant["bounds"], parts: Partial<Grant> = {}): Grant {
  return {
    id: "g1",
    tool: DRAFT_SCHEDULE_ID,
    targets: ["*"],
    bounds,
    rate: null,
    created_at: iso(CLOCK_START - 24 * 60 * MINUTE_MS),
    expires_at: iso(CLOCK_START + 24 * 60 * MINUTE_MS),
    reason: "the weekly letter",
    ...parts,
  }
}

/** Leaves the ledger of the `n`th earlier call of `tool` on `draft` whose outcome is unknown, sent `n` minutes ago. */
async function leaveUnsettled(n: number, parts: { tool?: string; draft?: number } = {}): Promise<void> {
  const { tool = DRAFT_SCHEDULE_ID, draft = DRAFT_ID } = parts
  const at = iso(CLOCK_START - n * MINUTE_MS)
  await leftover(fixture.paths, idOf(n), ledgerOf([ledgerStep({ step: "schedule", at })], { tool, draft, started: at }))
}

/** The arguments of a call `parts` change, for a time that is in the window of the fixture's clock. */
function args(parts: Record<string, unknown> = {}) {
  return scheduleArgs({ at: FUTURE_AT, ...parts })
}

/** Checks the call `parts` make against the grants, as `invoke` does before it runs a tool. */
function checked(parts: Record<string, unknown> = {}) {
  return grantCheck(substackDraftSchedule, args(parts), ctx, "check")
}

describe("substack_draft_schedule while no one can be asked", () => {
  test("a call no grant covers is refused as forbidden, with no grant named, before anything runs", async () => {
    await expect(invoke(substackDraftSchedule, args(), ctx)).rejects.toMatchObject({
      ...NOT_COVERED,
      details: { reason: "no_grant", tool: DRAFT_SCHEDULE_ID },
    })
    expect(fixture.server.requests).toEqual([])
  })

  test("a grant of another tool does not cover it", async () => {
    await addGrant(grants, grant({}, { tool: DRAFT_PUBLISH_ID }))
    await expect(checked()).rejects.toMatchObject({ ...NOT_COVERED, details: { reason: "no_grant" } })
  })

  test("a grant that sets no bound covers a call that emails, and one that does not", async () => {
    await addGrant(grants, grant({}))
    await leaveUnsettled(1)
    await leaveUnsettled(2)
    await expect(checked({ send_email: true })).resolves.toMatchObject({ seq: 0 })
    await expect(checked({ send_email: false })).resolves.toMatchObject({ seq: 0 })
  })

  test("a grant naming a target does not cover it, since a release's target is never told", async () => {
    await addGrant(grants, grant({}, { targets: ["default/ann.substack.com"] }))
    await expect(checked()).rejects.toMatchObject({ ...NOT_COVERED, details: { reason: "target" } })
  })

  test("a grant with `email` not allowed covers a call that sends none, and not one that does", async () => {
    await addGrant(grants, grant({ email: false }))
    await expect(checked({ send_email: false })).resolves.toMatchObject({ seq: 0 })
    await expect(checked({ send_email: true })).rejects.toMatchObject({
      ...NOT_COVERED,
      details: { reason: "bound", bound: "email" },
    })
  })

  test("a grant with `email` allowed covers both", async () => {
    await addGrant(grants, grant({ email: true }))
    await expect(checked({ send_email: true })).resolves.toMatchObject({ seq: 0 })
    await expect(checked({ send_email: false })).resolves.toMatchObject({ seq: 0 })
  })

  test("the time asked for is not a bound: a grant covers any time the call may name", async () => {
    await addGrant(grants, grant({ email: false }))
    await expect(checked({ send_email: false, at: "2026-12-08T00:00:00Z" })).resolves.toMatchObject({ seq: 0 })
    await expect(checked({ send_email: false, at: "2027-12-01T00:00:00Z" })).resolves.toMatchObject({ seq: 0 })
  })
})

describe("the earlier calls whose outcome is unknown, under a grant", () => {
  test("`unsettled: 0` refuses while an unsettled schedule of that draft exists, and covers while none does", async () => {
    await addGrant(grants, grant({ unsettled: 0 }))
    await expect(checked()).resolves.toMatchObject({ seq: 0 })
    await leaveUnsettled(1)
    await expect(checked()).rejects.toMatchObject({
      ...NOT_COVERED,
      details: { reason: "bound", bound: "unsettled" },
    })
  })

  test("an unsettled call on another draft, or of another tool, is not counted", async () => {
    await addGrant(grants, grant({ unsettled: 0 }))
    await leaveUnsettled(1, { draft: DRAFT_ID + 1 })
    await leaveUnsettled(2, { tool: DRAFT_PUBLISH_ID })
    await expect(checked()).resolves.toMatchObject({ seq: 0 })
    await expect(checked({ draft: String(DRAFT_ID + 1) })).rejects.toMatchObject({
      details: { reason: "bound", bound: "unsettled" },
    })
  })

  test("`unsettled: 1` tolerates one and refuses two", async () => {
    await addGrant(grants, grant({ unsettled: 1 }))
    await leaveUnsettled(1)
    await expect(checked()).resolves.toMatchObject({ seq: 0 })
    await leaveUnsettled(2)
    await expect(checked()).rejects.toMatchObject({ details: { reason: "bound", bound: "unsettled" } })
  })

  test("both bounds apply together, and the one that fails is named", async () => {
    await addGrant(grants, grant({ email: false, unsettled: 0 }))
    await leaveUnsettled(1)
    await expect(checked({ send_email: true })).rejects.toMatchObject({ details: { reason: "bound" } })
    await expect(checked({ send_email: false })).rejects.toMatchObject({ details: { bound: "unsettled" } })
  })
})

describe("the measure of a call", () => {
  test("is whether it emails and how many earlier calls on the draft are unsettled, from one read that contacts nothing", async () => {
    await leaveUnsettled(1)
    await leaveUnsettled(2)
    expect(await substackDraftSchedule.measure?.(args({ send_email: false }), ctx)).toEqual({
      email: false,
      unsettled: 2,
    })
    expect(fixture.server.requests).toEqual([])
    const state = await fixture.state()
    expect([state.reads, state.writes]).toEqual([[], []])
  })

  test("fails for an account that is not set up, so a grant that sets a bound covers nothing then", async () => {
    await addGrant(grants, grant({ unsettled: 5 }))
    await expect(substackDraftSchedule.measure?.(args({ account: "nobody" }), ctx)).rejects.toMatchObject({
      code: "not_found",
    })
    await expect(checked({ account: "nobody" })).rejects.toMatchObject(NOT_COVERED)
  })
})
