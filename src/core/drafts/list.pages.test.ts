import { describe, expect, test } from "bun:test"
import { encodeCursor, type CursorScope } from "../substack/cursor"
import { toolError } from "../substack/client.testing"
import { MAX_OFFSET } from "../substack/offset"
import { membership, ownCall, profileWith } from "../substack/own-publication.testing"
import { draftItem, draftsReply, listArgs, pageUrl } from "./drafts.testing"
import { readDrafts } from "./list"

/** The scope of the cursors `list` gives for the publication `ann`. */
const ANN: CursorScope = { read: "drafts", args: { publication: "ann.substack.com" } }

/** `count` drafts with ids from `first` down. */
function items(count: number, first = count): Record<string, unknown>[] {
  return Array.from({ length: count }, (_, index) => draftItem(first - index))
}

/** The offsets of the pages a call was asked for. */
function offsets(requests: string[]): number[] {
  return requests
    .filter((url) => url.includes("/drafts?"))
    .map((url) => Number(new URL(url).searchParams.get("offset")))
}

/** The first cursor of a page that goes on: `ann`'s, or that of the publication `parts` name. */
async function firstCursor(parts: Record<string, unknown> = {}): Promise<string> {
  const call = ownCall(() => draftsReply(items(2), { hasMore: true }))
  const { cursor } = await readDrafts(listArgs({ limit: 2, ...parts }), call)
  if (cursor === null) throw new Error("expected a cursor")
  return cursor
}

describe("readDrafts's pages", () => {
  test("a continued page asks from the offset in the cursor", async () => {
    const cursor = await firstCursor()
    const call = ownCall(() => draftsReply(items(2, 8)))
    await readDrafts(listArgs({ limit: 2, cursor }), call)
    expect(call.requests[1]).toBe(pageUrl(2, 2))
  })

  test("follows the pages to the end: a page without `hasMore` ends them", async () => {
    const call = ownCall((url) => {
      const offset = Number(url.searchParams.get("offset"))
      return draftsReply(items(offset === 4 ? 1 : 2, 5 - offset), { hasMore: offset < 4 })
    })
    const ids: number[] = []
    let cursor: string | undefined
    do {
      const page = await readDrafts(listArgs({ limit: 2, cursor }), call)
      ids.push(...page.drafts.map((draft) => draft.id))
      cursor = page.cursor ?? undefined
    } while (cursor !== undefined)
    expect(ids).toEqual([5, 4, 3, 2, 1])
    expect(offsets(call.requests)).toEqual([0, 2, 4])
    expect(call.calls).toHaveLength(3)
  })

  test("`hasMore` decides, whatever the size of the page or `nextCursor` says", async () => {
    const more = await readDrafts(
      listArgs({ limit: 5 }),
      ownCall(() => draftsReply(items(1), { hasMore: true, nextCursor: null })),
    )
    expect(more.cursor).not.toBeNull()
    const done = await readDrafts(
      listArgs({ limit: 2 }),
      ownCall(() => draftsReply(items(2), { hasMore: false, nextCursor: "abc" })),
    )
    expect(done.cursor).toBeNull()
  })

  test.each([
    ["absent", undefined],
    ["text", "true"],
    ["a number", 1],
    ["null", null],
  ])("a `hasMore` that is %s ends the pages", async (_name, hasMore) => {
    const call = ownCall(() => draftsReply(items(2), { hasMore }))
    expect((await readDrafts(listArgs({ limit: 2 }), call)).cursor).toBeNull()
  })

  test("an empty page ends the pages even when `hasMore` says more", async () => {
    const call = ownCall(() => draftsReply([], { hasMore: true }))
    expect((await readDrafts(listArgs({ limit: 2 }), call)).cursor).toBeNull()
  })

  test("a bare list continues while it is full and ends when it is short", async () => {
    const full = await readDrafts(
      listArgs({ limit: 2 }),
      ownCall(() => items(2)),
    )
    expect(full.cursor).not.toBeNull()
    expect(full.drafts).toHaveLength(2)
    const short = await readDrafts(
      listArgs({ limit: 2 }),
      ownCall(() => items(1)),
    )
    expect(short.cursor).toBeNull()
    const empty = await readDrafts(
      listArgs({ limit: 2 }),
      ownCall(() => []),
    )
    expect(empty.cursor).toBeNull()
  })

  test("the offset cap ends the pages", async () => {
    const asked = async (offset: number) => {
      const cursor = encodeCursor(ANN, String(offset))
      const call = ownCall(() => draftsReply(items(20), { hasMore: true }))
      return (await readDrafts(listArgs({ cursor, publication: "ann" }), call)).cursor
    }
    expect(await asked(MAX_OFFSET - 20 - 20)).not.toBeNull()
    expect(await asked(MAX_OFFSET - 20)).not.toBeNull()
    expect(await asked(MAX_OFFSET - 19)).toBeNull()
    expect(await asked(MAX_OFFSET)).toBeNull()
  })

  test("accepts the cursor with another limit and the publication written another way", async () => {
    const cursor = await firstCursor({ publication: "ann" })
    const call = ownCall(() => draftsReply([]))
    await readDrafts(listArgs({ cursor, limit: 3, publication: "https://ann.substack.com/archive" }), call)
    expect(call.requests[1]).toBe(pageUrl(2, 3))
  })

  test("a cursor of a named publication continues that one", async () => {
    const profile = profileWith([membership(1, { is_primary: true }), membership(2)])
    const call = ownCall(() => draftsReply(items(2), { hasMore: true }), profile)
    const { cursor } = await readDrafts(listArgs({ limit: 2, publication: "letter2" }), call)
    const next = ownCall(() => draftsReply([]), profile)
    await readDrafts(listArgs({ cursor: cursor!, publication: "letter2.substack.com" }), next)
    expect(next.requests[1]).toStartWith("https://letter2.substack.com/api/v1/drafts?filter=draft&offset=2")
  })
})

describe("readDrafts refuses a cursor before any request", () => {
  test.each([
    ["of the default publication used with one named", { publication: "ann" }, {}],
    ["of a named publication used with another", { publication: "other-secret" }, { publication: "ann" }],
    ["of a named publication used without it", {}, { publication: "ann" }],
  ])("%s", async (_name, used, made) => {
    const cursor = await firstCursor(made)
    const call = ownCall(() => draftsReply([]))
    const error = await toolError(readDrafts(listArgs({ cursor, ...used }), call))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).not.toContain("secret")
    expect(call.requests).toEqual([])
    expect(call.calls).toEqual([])
  })

  test.each([
    ["the published read's", encodeCursor({ read: "published", args: { publication: null } }, "2")],
    ["another read's", encodeCursor({ read: "archive", args: { publication: "ann.substack.com", query: null } }, "2")],
    ["an inbox's", encodeCursor({ read: "inbox", args: {} }, "2")],
    ["malformed", "secret-nonsense"],
    ["empty", ""],
    ["of an offset of 0", encodeCursor({ read: "drafts", args: { publication: null } }, "0")],
    ["of an offset with a leading zero", encodeCursor({ read: "drafts", args: { publication: null } }, "02")],
    [
      "of an offset past the cap",
      encodeCursor({ read: "drafts", args: { publication: null } }, String(MAX_OFFSET + 1)),
    ],
    ["of an offset that is not a number", encodeCursor({ read: "drafts", args: { publication: null } }, "abc")],
  ])("%s", async (_name, cursor) => {
    const call = ownCall(() => draftsReply([]))
    const error = await toolError(readDrafts(listArgs({ cursor }), call))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).not.toContain("secret-nonsense")
    expect(call.requests).toEqual([])
    expect(call.calls).toEqual([])
  })
})
