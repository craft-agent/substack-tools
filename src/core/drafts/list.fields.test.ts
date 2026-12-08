import { describe, expect, test } from "bun:test"
import { ownCall } from "../substack/own-publication.testing"
import { draftItem, draftsReply, listArgs } from "./drafts.testing"
import { readDrafts } from "./list"

/** What `list` makes of one draft whose item is `draftItem(1, parts)`. */
async function shaped(parts: Record<string, unknown>) {
  const call = ownCall(() => draftsReply([draftItem(1, parts)]))
  return (await readDrafts(listArgs(), call)).drafts[0]!
}

describe("a draft's title and subtitle", () => {
  test.each([
    ["`draft_title` is used first", { draft_title: "Draft", title: "Post" }, "Draft"],
    ["`title` is used when `draft_title` is null", { draft_title: null, title: "Post" }, "Post"],
    ["`title` is used when `draft_title` is blank", { draft_title: " \n ", title: "Post" }, "Post"],
    ["`title` is used when `draft_title` is not text", { draft_title: 5, title: "Post" }, "Post"],
    ["`title` is used when `draft_title` is absent", { draft_title: undefined, title: "Post" }, "Post"],
    ["neither gives null", { draft_title: null, title: null }, null],
    ["both blank give null, never a placeholder", { draft_title: "  ", title: "" }, null],
    ["both of another type give null", { draft_title: 1, title: {} }, null],
    ["a title is folded to one line", { draft_title: " A\n\n  B\tC " }, "A B C"],
  ])("%s", async (_name, parts, expected) => {
    expect((await shaped(parts)).title).toBe(expected as string | null)
  })

  test.each([
    ["`draft_subtitle` is used first", { draft_subtitle: "Sub", subtitle: "Other" }, "Sub"],
    ["`subtitle` is used when `draft_subtitle` is absent", { subtitle: "Other" }, "Other"],
    ["`subtitle` is used when `draft_subtitle` is blank", { draft_subtitle: "", subtitle: "Other" }, "Other"],
    ["neither gives null", {}, null],
    ["a subtitle of another type gives null", { draft_subtitle: 3, subtitle: [] }, null],
    ["a subtitle is folded to one line", { draft_subtitle: "A\nB" }, "A B"],
  ])("%s", async (_name, parts, expected) => {
    expect((await shaped(parts)).subtitle).toBe(expected as string | null)
  })

  test("a title and a subtitle are cut at 300 code points and named in `clipped`", async () => {
    const draft = await shaped({ draft_title: "t".repeat(301), draft_subtitle: "😀".repeat(301) })
    expect(Array.from(draft.title!)).toHaveLength(300)
    expect(Array.from(draft.subtitle!)).toHaveLength(300)
    expect(draft.clipped).toEqual(["title", "subtitle"])
  })

  test("a title of exactly 300 code points is not cut", async () => {
    const draft = await shaped({ draft_title: "t".repeat(300) })
    expect(draft.title).toBe("t".repeat(300))
    expect(draft.clipped).toEqual([])
  })
})

describe("a draft's audience and type", () => {
  test.each([
    ["text", "only_paid", "only_paid"],
    ["folded to one line", " only\n paid ", "only paid"],
    ["blank", " ", null],
    ["absent", undefined, null],
    ["null", null, null],
    ["a number", 3, null],
  ])("is %s", async (_name, value, expected) => {
    expect((await shaped({ audience: value })).audience).toBe(expected as string | null)
    expect((await shaped({ type: value })).type).toBe(expected as string | null)
  })

  test("are cut at 40 code points and named in `clipped`, after the title and the subtitle", async () => {
    const draft = await shaped({ draft_title: "t".repeat(301), audience: "a".repeat(41), type: "y".repeat(41) })
    expect(draft.audience).toBe("a".repeat(40))
    expect(draft.type).toBe("y".repeat(40))
    expect(draft.clipped).toEqual(["title", "audience", "type"])
  })
})

describe("a draft's dates", () => {
  test.each([
    ["an ISO date in UTC", "2026-12-05T09:30:00.000Z", "2026-12-05T09:30:00.000Z"],
    ["a date with an offset, as UTC", "2026-12-05T10:30:00+01:00", "2026-12-05T09:30:00.000Z"],
    ["text that is no date", "yesterday-ish", null],
    ["blank", "", null],
    ["a number", 1780000000000, null],
    ["null", null, null],
    ["absent", undefined, null],
  ])("`updated` and `created` are %s", async (_name, value, expected) => {
    const draft = await shaped({ draft_updated_at: value, draft_created_at: value })
    expect(draft.updated).toBe(expected as string | null)
    expect(draft.created).toBe(expected as string | null)
  })
})

describe("a draft's release", () => {
  test.each([
    ["no schedules", undefined, null],
    ["an empty list", [], null],
    ["a value that is no list", { trigger_at: "2026-12-20T08:00:00.000Z" }, null],
    ["the first entry's date", [{ trigger_at: "2026-12-20T08:00:00.000Z" }], "2026-12-20T08:00:00.000Z"],
    ["a date with an offset, as UTC", [{ trigger_at: "2026-12-20T09:00:00+01:00" }], "2026-12-20T08:00:00.000Z"],
    [
      "the first of two entries",
      [{ trigger_at: "2026-12-20T08:00:00Z" }, { trigger_at: "2027-01-01T00:00:00Z" }],
      "2026-12-20T08:00:00.000Z",
    ],
    [
      "the first entry that holds a date, after bad ones",
      [null, "x", { trigger_at: "soon" }, { trigger_at: 5 }, {}, { trigger_at: "2026-12-21T08:00:00Z" }],
      "2026-12-21T08:00:00.000Z",
    ],
    ["only entries without a date", [null, { trigger_at: "soon" }, {}], null],
  ])("`scheduled_for` is from %s", async (_name, postSchedules, expected) => {
    expect((await shaped({ postSchedules })).scheduled_for).toBe(expected as string | null)
  })

  test.each([
    ["true", true, true],
    ["false", false, false],
    ["absent", undefined, null],
    ["null", null, null],
    ["text", "true", null],
    ["a number", 1, null],
  ])("`emails_on_release` is %s", async (_name, should_send_email, expected) => {
    expect((await shaped({ should_send_email })).emails_on_release).toBe(expected as boolean | null)
  })
})
