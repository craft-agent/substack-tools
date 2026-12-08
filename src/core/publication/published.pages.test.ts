import { describe, expect, test } from "bun:test"
import { encodeCursor, type CursorScope } from "../substack/cursor"
import { toolError } from "../substack/client.testing"
import { MAX_OFFSET } from "../substack/offset"
import { membership, profileWith } from "../substack/own-publication.testing"
import { pageUrl, publicationCall, publishedArgs, publishedItem, publishedReply } from "./publication.testing"
import { readPublished } from "./published"

/** The scope of the cursors `published` gives for the publication `ann`. */
const ANN: CursorScope = { read: "published", args: { publication: "ann.substack.com" } }

/** `count` published posts with ids from `first` down. */
function items(count: number, first = count): Record<string, unknown>[] {
  return Array.from({ length: count }, (_, index) => publishedItem(first - index))
}

/** The offsets of the pages a call was asked for. */
function offsets(requests: string[]): number[] {
  return requests
    .filter((url) => url.includes("/post_management/"))
    .map((url) => Number(new URL(url).searchParams.get("offset")))
}

/** The first cursor of a page that goes on: `ann`'s, or that of the publication `parts` name. */
async function firstCursor(parts: Record<string, unknown> = {}): Promise<string> {
  const call = publicationCall(() => publishedReply(items(2), { total: 50 }))
  const { cursor } = await readPublished(publishedArgs({ limit: 2, ...parts }), call)
  if (cursor === null) throw new Error("expected a cursor")
  return cursor
}

describe("readPublished's pages", () => {
  test("a continued page asks from the offset in the cursor", async () => {
    const cursor = await firstCursor()
    const call = publicationCall(() => publishedReply(items(2, 8), { total: 50, offset: 2 }))
    await readPublished(publishedArgs({ limit: 2, cursor }), call)
    expect(call.requests[1]).toBe(pageUrl(2, 2))
  })

  test("follows the pages to the end: a short page ends them", async () => {
    const call = publicationCall((url) => {
      const offset = Number(url.searchParams.get("offset"))
      return publishedReply(items(offset === 4 ? 1 : 2, 5 - offset), { total: 99 })
    })
    const ids: number[] = []
    let cursor: string | undefined
    do {
      const page = await readPublished(publishedArgs({ limit: 2, cursor }), call)
      ids.push(...page.posts.map((post) => post.id))
      cursor = page.cursor ?? undefined
    } while (cursor !== undefined)
    expect(ids).toEqual([5, 4, 3, 2, 1])
    expect(offsets(call.requests)).toEqual([0, 2, 4])
    expect(call.calls).toHaveLength(3)
  })

  test("reaching the total ends the pages even on a full page", async () => {
    const call = publicationCall(() => publishedReply(items(2), { total: 4 }))
    const first = await readPublished(publishedArgs({ limit: 2 }), call)
    expect(first.cursor).not.toBeNull()
    const last = await readPublished(publishedArgs({ limit: 2, cursor: first.cursor! }), call)
    expect(offsets(call.requests)).toEqual([0, 2])
    expect(last.cursor).toBeNull()
  })

  test("a total that is not given leaves a full page to continue and a short one to end", async () => {
    const full = await readPublished(
      publishedArgs({ limit: 2 }),
      publicationCall(() => publishedReply(items(2), { total: undefined })),
    )
    expect(full).toMatchObject({ total: null })
    expect(full.cursor).not.toBeNull()
    const short = await readPublished(
      publishedArgs({ limit: 2 }),
      publicationCall(() => publishedReply(items(1), { total: null })),
    )
    expect(short.cursor).toBeNull()
  })

  test("a page of no posts ends the pages even when the total says more", async () => {
    const call = publicationCall(() => publishedReply([], { total: 10 }))
    expect((await readPublished(publishedArgs({ limit: 2 }), call)).cursor).toBeNull()
  })

  test("a capped total is a floor: reaching it does not end the pages, a short page does", async () => {
    const full = publicationCall(() => publishedReply(items(2), { total: 2, isCapped: true }))
    const page = await readPublished(publishedArgs({ limit: 2 }), full)
    expect(page.total_capped).toBe(true)
    expect(page.cursor).not.toBeNull()
    const short = publicationCall(() => publishedReply(items(1), { total: 2, isCapped: true }))
    expect((await readPublished(publishedArgs({ limit: 2 }), short)).cursor).toBeNull()
  })

  test("the offset cap ends the pages", async () => {
    const asked = async (offset: number) => {
      const cursor = encodeCursor(ANN, String(offset))
      const call = publicationCall(() => publishedReply(items(20), { total: null }))
      return (await readPublished(publishedArgs({ cursor, publication: "ann" }), call)).cursor
    }
    expect(await asked(MAX_OFFSET - 20 - 20)).not.toBeNull()
    expect(await asked(MAX_OFFSET - 20)).not.toBeNull()
    expect(await asked(MAX_OFFSET - 19)).toBeNull()
    expect(await asked(MAX_OFFSET)).toBeNull()
  })

  test("accepts the cursor with another limit and the publication written another way", async () => {
    const cursor = await firstCursor({ publication: "ann" })
    const call = publicationCall(() => publishedReply([]))
    await readPublished(publishedArgs({ cursor, limit: 3, publication: "https://ann.substack.com/archive" }), call)
    expect(call.requests[1]).toBe(pageUrl(2, 3))
  })

  test("a cursor of a named publication continues that one", async () => {
    const profile = profileWith([membership(1, { is_primary: true }), membership(2)])
    const call = publicationCall(() => publishedReply(items(2), { total: 50 }), profile)
    const { cursor } = await readPublished(publishedArgs({ limit: 2, publication: "letter2" }), call)
    const next = publicationCall(() => publishedReply([]), profile)
    await readPublished(publishedArgs({ cursor: cursor!, publication: "letter2.substack.com" }), next)
    expect(next.requests[1]).toStartWith("https://letter2.substack.com/api/v1/post_management/published?offset=2")
  })
})

describe("readPublished refuses a cursor before any request", () => {
  test.each([
    ["of the default publication used with one named", { publication: "ann" }, {}],
    ["of a named publication used with another", { publication: "other-secret" }, { publication: "ann" }],
    ["of a named publication used without it", {}, { publication: "ann" }],
  ])("%s", async (_name, used, made) => {
    const cursor = await firstCursor(made)
    const call = publicationCall(() => publishedReply([]))
    const error = await toolError(readPublished(publishedArgs({ cursor, ...used }), call))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).not.toContain("secret")
    expect(call.requests).toEqual([])
    expect(call.calls).toEqual([])
  })

  test.each([
    ["another read's", encodeCursor({ read: "archive", args: { publication: "ann.substack.com", query: null } }, "2")],
    ["an inbox's", encodeCursor({ read: "inbox", args: {} }, "2")],
    ["malformed", "secret-nonsense"],
    ["empty", ""],
    ["of an offset of 0", encodeCursor({ read: "published", args: { publication: null } }, "0")],
    ["of a signed offset", encodeCursor({ read: "published", args: { publication: null } }, "+2")],
    ["of an offset with a leading zero", encodeCursor({ read: "published", args: { publication: null } }, "02")],
    ["of a fractional offset", encodeCursor({ read: "published", args: { publication: null } }, "2.5")],
    [
      "of an offset past the cap",
      encodeCursor({ read: "published", args: { publication: null } }, String(MAX_OFFSET + 1)),
    ],
    ["of an offset that is not a number", encodeCursor({ read: "published", args: { publication: null } }, "abc")],
  ])("%s", async (_name, cursor) => {
    const call = publicationCall(() => publishedReply([]))
    const error = await toolError(readPublished(publishedArgs({ cursor }), call))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).not.toContain("secret-nonsense")
    expect(call.requests).toEqual([])
    expect(call.calls).toEqual([])
  })
})
