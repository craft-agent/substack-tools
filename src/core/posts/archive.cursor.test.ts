import { describe, expect, test } from "bun:test"
import { fakeCall } from "../substack/call.testing"
import { toolError } from "../substack/client.testing"
import { MAX_CURSOR_LENGTH } from "../substack/cursor"
import { readArchive } from "./archive"
import { archiveArgs, archiveItem, archiveReply, DATE_CURSOR, OFFSET_CURSOR } from "./posts.testing"

/** The cursor of a first page that Substack says goes on. */
async function firstCursor(parts: Record<string, unknown> = {}, own = DATE_CURSOR): Promise<string> {
  const call = fakeCall(() => archiveReply([archiveItem(9)], own))
  const { cursor } = await readArchive(archiveArgs(parts), call)
  if (cursor === null) throw new Error("expected a cursor")
  return cursor
}

describe("readArchive with a cursor", () => {
  test("continues from Substack's own cursor, passed through unchanged, and sends no offset", async () => {
    const cursor = await firstCursor()
    expect(cursor).not.toBe(DATE_CURSOR)
    const call = fakeCall(() => archiveReply([archiveItem(8)]))
    await readArchive(archiveArgs({ cursor }), call)
    const url = new URL(call.requests[0]!)
    expect(url.searchParams.get("cursor")).toBe(DATE_CURSOR)
    expect([...url.searchParams.keys()]).toEqual(["sort", "limit", "cursor"])
  })

  test("continues a search from its own cursor", async () => {
    const cursor = await firstCursor({ query: "ai" }, OFFSET_CURSOR)
    const call = fakeCall(() => archiveReply([archiveItem(8)]))
    await readArchive(archiveArgs({ query: "ai", cursor }), call)
    const url = new URL(call.requests[0]!)
    expect([...url.searchParams.keys()]).toEqual(["sort", "search", "limit", "cursor"])
    expect(url.searchParams.get("cursor")).toBe(OFFSET_CURSOR)
    expect(url.searchParams.has("offset")).toBe(false)
  })

  test("follows the cursor to the end over three pages", async () => {
    const pages: Record<string, { items: number[]; next?: string }> = {
      "": { items: [6, 5], next: "own-1" },
      "own-1": { items: [4, 3], next: "own-2" },
      "own-2": { items: [2] },
    }
    const call = fakeCall((url) => {
      const page = pages[url.searchParams.get("cursor") ?? ""]!
      return archiveReply(
        page.items.map((id) => archiveItem(id)),
        page.next,
      )
    })
    const ids: number[] = []
    let cursor: string | undefined
    do {
      const page = await readArchive(archiveArgs({ cursor, limit: 2 }), call)
      ids.push(...page.posts.map((post) => post.id))
      cursor = page.cursor ?? undefined
    } while (cursor !== undefined)
    expect(ids).toEqual([6, 5, 4, 3, 2])
    expect(call.requests).toHaveLength(3)
  })

  test("accepts the same cursor with another limit", async () => {
    const cursor = await firstCursor()
    const call = fakeCall(() => archiveReply([]))
    await readArchive(archiveArgs({ cursor, limit: 3 }), call)
    expect(new URL(call.requests[0]!).searchParams.get("limit")).toBe("3")
  })

  test("accepts the same publication written another way", async () => {
    const cursor = await firstCursor()
    const call = fakeCall(() => archiveReply([]))
    await readArchive(archiveArgs({ publication: "https://ann.substack.com/archive", cursor }), call)
    expect(call.requests).toHaveLength(1)
  })

  test.each([
    ["another publication", { publication: "bob-secret" }],
    ["another query", { query: "different" }],
    ["a query added", { query: "added" }],
  ])("refuses a cursor used with %s, before any request", async (_name, parts) => {
    const cursor = await firstCursor()
    const call = fakeCall(() => archiveReply([]))
    const error = await toolError(readArchive(archiveArgs({ cursor, ...parts }), call))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).not.toContain("secret")
    expect(call.requests).toEqual([])
    expect(call.calls).toEqual([])
  })

  test("refuses a cursor of a search used without its query", async () => {
    const cursor = await firstCursor({ query: "ai" }, OFFSET_CURSOR)
    const call = fakeCall(() => archiveReply([]))
    expect((await toolError(readArchive(archiveArgs({ cursor }), call))).code).toBe("invalid_argument")
    expect(call.requests).toEqual([])
  })

  test("refuses a malformed cursor, before any request, without echoing it", async () => {
    const call = fakeCall(() => archiveReply([]))
    const error = await toolError(readArchive(archiveArgs({ cursor: "secret-nonsense" }), call))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).not.toContain("secret-nonsense")
    expect(call.requests).toEqual([])
  })

  test("fails when Substack's own cursor is too long to carry", async () => {
    const call = fakeCall(() => archiveReply([archiveItem(1)], "x".repeat(MAX_CURSOR_LENGTH)))
    expect((await toolError(readArchive(archiveArgs(), call))).code).toBe("upstream_error")
  })
})
