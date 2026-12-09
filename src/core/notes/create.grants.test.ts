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
import { substackNoteCreate } from "./create"
import { noteArgs } from "./notes.testing"
import { MAX_NOTE_LENGTH, NOTE_CREATE_ID } from "./schemas"

const KEY = Buffer.alloc(32, 7)
const NOT_COVERED = { code: "forbidden" }

let fixture: PacedFixture
let grants: GrantContext
let ctx: ToolContext

beforeEach(async () => {
  fixture = await pacedFixture()
  grants = { unattended: true, dir: join(await tempStateDir(), "grants"), key: KEY, now: () => new Date(CLOCK_START) }
  ctx = contextFor(fixture, { grants })
})

afterEach(cleanUpPaced)

/** A grant of the Note tool for any target, with `bounds`. */
function grant(bounds: Grant["bounds"], parts: Partial<Grant> = {}): Grant {
  return {
    id: "g1",
    tool: NOTE_CREATE_ID,
    targets: ["*"],
    bounds,
    rate: null,
    created_at: iso(CLOCK_START - 24 * 60 * MINUTE_MS),
    expires_at: iso(CLOCK_START + 24 * 60 * MINUTE_MS),
    reason: "the daily Note",
    ...parts,
  }
}

/** Leaves the ledger of the `n`th earlier call of `tool` whose outcome is unknown, sent `n` minutes ago; a Note has no publication. */
async function leaveUnsettled(n: number, tool = NOTE_CREATE_ID): Promise<void> {
  const at = iso(CLOCK_START - n * MINUTE_MS)
  await leftover(
    fixture.paths,
    idOf(n),
    ledgerOf([ledgerStep({ step: "post_note", at })], { tool, publication: null, started: at }),
  )
}

/** Checks the call `parts` make against the grants, as `invoke` does before it runs a tool. */
function checked(parts: Record<string, unknown> = {}) {
  return grantCheck(substackNoteCreate, noteArgs(parts), ctx, "check")
}

describe("substack_note_create while no one can be asked", () => {
  test("a call no grant covers is refused as forbidden, with no grant named, before anything runs", async () => {
    await expect(invoke(substackNoteCreate, noteArgs(), ctx)).rejects.toMatchObject({
      ...NOT_COVERED,
      details: { reason: "no_grant", tool: NOTE_CREATE_ID },
    })
    expect(fixture.server.requests).toEqual([])
  })

  test("a grant that sets no bound covers a Note of any length, whatever is unsettled", async () => {
    await addGrant(grants, grant({}))
    await leaveUnsettled(1)
    await leaveUnsettled(2)
    await expect(checked()).resolves.toMatchObject({ seq: 0 })
    await expect(checked({ text: "a".repeat(MAX_NOTE_LENGTH) })).resolves.toMatchObject({ seq: 0 })
  })

  test("a grant naming a target does not cover it, since a Note's target is never told", async () => {
    await addGrant(grants, grant({}, { targets: ["default/ann.substack.com"] }))
    await expect(checked()).rejects.toMatchObject({ ...NOT_COVERED, details: { reason: "target" } })
  })

  test("a call whose text is refused never reaches the grant: the gate comes first", async () => {
    await addGrant(grants, grant({}))
    await expect(invoke(substackNoteCreate, { text: "   " }, ctx)).rejects.toMatchObject({
      code: "invalid_argument",
      details: { reason: "empty" },
    })
  })
})

describe("the length of a Note, under a grant", () => {
  test("`length: 100` covers a Note of 100 characters and refuses one of 101", async () => {
    await addGrant(grants, grant({ length: 100 }))
    await expect(checked({ text: "a".repeat(100) })).resolves.toMatchObject({ seq: 0 })
    await expect(checked({ text: "a".repeat(101) })).rejects.toMatchObject({
      ...NOT_COVERED,
      details: { reason: "bound", bound: "length" },
    })
  })

  test("is counted after the spaces around the text, and in code points", async () => {
    await addGrant(grants, grant({ length: 3 }))
    await expect(checked({ text: "  abc\n " })).resolves.toMatchObject({ seq: 0 })
    await expect(checked({ text: "😀😀😀" })).resolves.toMatchObject({ seq: 0 })
    await expect(checked({ text: "😀😀😀😀" })).rejects.toMatchObject({ details: { bound: "length" } })
  })
})

describe("the earlier Notes whose outcome is unknown, under a grant", () => {
  test("`unsettled: 0` refuses while an unsettled Note exists, and covers while none does", async () => {
    await addGrant(grants, grant({ unsettled: 0 }))
    await expect(checked()).resolves.toMatchObject({ seq: 0 })
    await leaveUnsettled(1)
    await expect(checked()).rejects.toMatchObject({
      ...NOT_COVERED,
      details: { reason: "bound", bound: "unsettled" },
    })
  })

  test("a call of another tool is not counted", async () => {
    await addGrant(grants, grant({ unsettled: 0 }))
    await leaveUnsettled(1, "substack_draft_publish")
    await expect(checked()).resolves.toMatchObject({ seq: 0 })
  })

  test("`unsettled: 1` tolerates one and refuses two", async () => {
    await addGrant(grants, grant({ unsettled: 1 }))
    await leaveUnsettled(1)
    await expect(checked()).resolves.toMatchObject({ seq: 0 })
    await leaveUnsettled(2)
    await expect(checked()).rejects.toMatchObject({ details: { reason: "bound", bound: "unsettled" } })
  })

  test("both bounds apply together, and the one that fails is named", async () => {
    await addGrant(grants, grant({ length: 10, unsettled: 0 }))
    await leaveUnsettled(1)
    await expect(checked({ text: "a".repeat(11) })).rejects.toMatchObject({ details: { reason: "bound" } })
    await expect(checked({ text: "a".repeat(10) })).rejects.toMatchObject({ details: { bound: "unsettled" } })
  })
})

describe("the measure of a call", () => {
  test("is the Note's length and how many earlier Notes are unsettled, from one read that contacts nothing", async () => {
    await leaveUnsettled(1)
    await leaveUnsettled(2)
    expect(await substackNoteCreate.measure?.(noteArgs({ text: " hello " }), ctx)).toEqual({ length: 5, unsettled: 2 })
    expect(fixture.server.requests).toEqual([])
    const state = await fixture.state()
    expect([state.reads, state.writes]).toEqual([[], []])
  })

  test("fails for an account that is not set up, so a grant that sets a bound covers nothing then", async () => {
    await addGrant(grants, grant({ unsettled: 5 }))
    await expect(substackNoteCreate.measure?.(noteArgs({ account: "nobody" }), ctx)).rejects.toMatchObject({
      code: "not_found",
    })
    await expect(checked({ account: "nobody" })).rejects.toMatchObject(NOT_COVERED)
  })
})
