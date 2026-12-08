import { describe, expect, test } from "bun:test"
import { archiveItem } from "../posts/posts.testing"
import { fakeCall } from "../substack/call.testing"
import { toolError } from "../substack/client.testing"
import { MAX_CURSOR_LENGTH, encodeCursor } from "../substack/cursor"
import { INBOX, inboxArgs, inboxReply } from "./inbox.testing"
import { readInbox } from "./read"

/** The cursor of a first page that Substack says goes on. */
async function firstCursor(own = "own-1"): Promise<string> {
  const call = fakeCall(() => inboxReply([archiveItem(9)], { more: true, cursor: own }))
  const { cursor } = await readInbox(inboxArgs(), call)
  if (cursor === null) throw new Error("expected a cursor")
  return cursor
}

describe("readInbox with a cursor", () => {
  test("continues from Substack's own cursor, passed through unchanged, with the limit of 20", async () => {
    const own = "WyJhYmMiLDEyM10="
    const cursor = await firstCursor(own)
    expect(cursor).not.toBe(own)
    const call = fakeCall(() => inboxReply([archiveItem(8)]))
    await readInbox(inboxArgs({ cursor }), call)
    const url = new URL(call.requests[0]!)
    expect(call.requests[0]).toBe(`${INBOX}&cursor=${encodeURIComponent(own)}`)
    expect(url.searchParams.get("cursor")).toBe(own)
    expect([...url.searchParams.keys()]).toEqual(["inboxType", "surface", "limit", "cursor"])
    expect(url.searchParams.get("limit")).toBe("20")
  })

  test("follows the cursor to the end over two pages", async () => {
    const call = fakeCall((url) =>
      url.searchParams.get("cursor") === null
        ? inboxReply([archiveItem(6), archiveItem(5)], { more: true, cursor: "own-1" })
        : inboxReply([archiveItem(4)], { more: false, cursor: "own-2" }),
    )
    const first = await readInbox(inboxArgs(), call)
    expect(first.cursor).not.toBeNull()
    const second = await readInbox(inboxArgs({ cursor: first.cursor! }), call)
    expect([...first.posts, ...second.posts].map((post) => post.id)).toEqual([6, 5, 4])
    expect(second.cursor).toBeNull()
    expect(call.requests).toHaveLength(2)
    expect(new URL(call.requests[1]!).searchParams.get("cursor")).toBe("own-1")
  })

  test("more with an empty page ends the pages", async () => {
    const call = fakeCall(() => inboxReply([], { more: true, cursor: "own-1" }))
    expect((await readInbox(inboxArgs(), call)).cursor).toBeNull()
  })

  test.each([
    ["no cursor", { more: true, cursor: undefined }],
    ["a blank cursor", { more: true, cursor: "" }],
    ["a cursor that is not text", { more: true, cursor: 7 }],
    ["more that is not true", { more: "true", cursor: "own-1" }],
    ["more false", { more: false, cursor: "own-1" }],
  ])("%s ends the pages", async (_name, parts) => {
    const call = fakeCall(() => inboxReply([archiveItem(1)], parts))
    expect((await readInbox(inboxArgs(), call)).cursor).toBeNull()
  })

  test("refuses a malformed cursor, before any request, without echoing it", async () => {
    const call = fakeCall(() => inboxReply([]))
    const error = await toolError(readInbox(inboxArgs({ cursor: "secret-nonsense" }), call))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).not.toContain("secret-nonsense")
    expect(call.requests).toEqual([])
    expect(call.calls).toEqual([])
  })

  test("refuses the cursor of an archive, before any request", async () => {
    const cursor = encodeCursor({ read: "archive", args: { publication: "ann.substack.com", query: null } }, "x")
    const call = fakeCall(() => inboxReply([]))
    expect((await toolError(readInbox(inboxArgs({ cursor }), call))).code).toBe("invalid_argument")
    expect(call.requests).toEqual([])
    expect(call.calls).toEqual([])
  })

  test("fails when Substack's own cursor is too long to carry", async () => {
    const call = fakeCall(() => inboxReply([archiveItem(1)], { more: true, cursor: "x".repeat(MAX_CURSOR_LENGTH) }))
    expect((await toolError(readInbox(inboxArgs(), call))).code).toBe("upstream_error")
  })
})
