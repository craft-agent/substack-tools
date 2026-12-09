import { afterEach, describe, expect, test } from "bun:test"
import type { UnsettledWrite } from "../substack/outbox-read"
import { cleanUpCreate } from "./create.testing"
import { DRAFT_PUBLISH_ID } from "./publish-schemas"
import { leaveUnsettled, releaseFixture } from "./release.testing"
import { countUnsettled, EMAIL_BOUND, UNSETTLED_BOUND, unsettledBy } from "./unsettled"

afterEach(cleanUpCreate)

const OTHER_TOOL = "substack_draft_schedule"

/** An unsettled write of `tool` on `draft`, sent at `at`. */
function write(tool: string, draft: number | null, at = "2026-03-01T11:00:00.000Z"): UnsettledWrite {
  return { tool, publication: "ann.substack.com", draft, step: "publish", status: "uncertain", started: at, at }
}

describe("the bounds of a release", () => {
  test("`email` is a yes or no, and `unsettled` a ceiling on earlier calls whose outcome is unknown", () => {
    expect(EMAIL_BOUND).toEqual({ kind: "allow", description: "Whether the release may email subscribers" })
    expect(UNSETTLED_BOUND).toEqual({
      kind: "max",
      description: "The most earlier calls of the tool on the same draft whose outcome is unknown",
    })
  })
})

describe("unsettledBy", () => {
  const writes = [
    write(DRAFT_PUBLISH_ID, 7, "2026-03-01T11:30:00.000Z"),
    write(OTHER_TOOL, 7),
    write(DRAFT_PUBLISH_ID, 8),
    write(DRAFT_PUBLISH_ID, null),
    write(DRAFT_PUBLISH_ID, 7, "2026-03-01T10:00:00.000Z"),
  ]

  test("keeps the writes of the tool on the draft, in their order", () => {
    expect(unsettledBy(writes, DRAFT_PUBLISH_ID, 7)).toEqual([writes[0], writes[4]])
  })

  test("keeps the writes of the tool on every draft, and on none, when no draft is given", () => {
    expect(unsettledBy(writes, DRAFT_PUBLISH_ID)).toEqual([writes[0], writes[2], writes[3], writes[4]])
  })

  test("gives none for a tool or a draft that has none, and never changes what it is given", () => {
    const before = [...writes]
    expect(unsettledBy(writes, "substack_note_create")).toEqual([])
    expect(unsettledBy(writes, DRAFT_PUBLISH_ID, 9)).toEqual([])
    expect(unsettledBy([], DRAFT_PUBLISH_ID, 7)).toEqual([])
    expect(writes).toEqual(before)
  })
})

describe("countUnsettled", () => {
  test("counts the earlier calls of the tool on the draft, through one read call that sends nothing", async () => {
    const fixture = await releaseFixture()
    await leaveUnsettled(fixture, 1)
    await leaveUnsettled(fixture, 2)
    await leaveUnsettled(fixture, 3, { draft: 8 })
    await leaveUnsettled(fixture, 4, { tool: OTHER_TOOL })
    expect(await countUnsettled(fixture.call, "default", DRAFT_PUBLISH_ID, 7)).toBe(2)
    expect(await countUnsettled(fixture.call, undefined, DRAFT_PUBLISH_ID)).toBe(3)
    expect(fixture.call.calls).toEqual([
      { account: "default", kind: "read" },
      { account: undefined, kind: "read" },
    ])
    expect(fixture.call.requests).toEqual([])
    expect(fixture.call.writes).toEqual([])
  })

  test("counts none when nothing was left", async () => {
    const fixture = await releaseFixture()
    expect(await countUnsettled(fixture.call, undefined, DRAFT_PUBLISH_ID, 7)).toBe(0)
  })
})
