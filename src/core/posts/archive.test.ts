import { describe, expect, test } from "bun:test"
import { fakeCall } from "../substack/call.testing"
import { UNTRUSTED_NOTE } from "../substack/clip"
import { readArchive } from "./archive"
import { ARCHIVE, archiveArgs, archiveItem, archiveReply, DATE_CURSOR } from "./posts.testing"
import { postReadInput, postReadOutput } from "./schemas"

describe("readArchive", () => {
  test("asks for the first page newest first, 10 posts", async () => {
    const call = fakeCall(() => archiveReply([archiveItem(3), archiveItem(2)]))
    const result = await readArchive(archiveArgs(), call)
    expect(call.requests).toEqual([`${ARCHIVE}?sort=new&limit=10`])
    expect(call.calls).toEqual([{ account: undefined, kind: "read" }])
    expect(result).toMatchObject({
      method: "archive",
      account: "default",
      publication: "ann.substack.com",
      query: null,
      cursor: null,
      note: UNTRUSTED_NOTE,
    })
    expect(result.posts.map((post) => post.id)).toEqual([3, 2])
  })

  test("the result parses with postReadOutput", async () => {
    const call = fakeCall(() => archiveReply([archiveItem(3)], DATE_CURSOR))
    expect(postReadOutput.safeParse(await readArchive(archiveArgs(), call)).success).toBe(true)
  })

  test("asks for a search with the query, then the limit", async () => {
    const call = fakeCall(() => archiveReply([archiveItem(1)]))
    const result = await readArchive(archiveArgs({ query: " ai \n agents ", limit: 25 }), call)
    expect(call.requests).toEqual([`${ARCHIVE}?sort=new&search=ai+agents&limit=25`])
    expect(result.query).toBe("ai agents")
  })

  test("reads a publication named by its own domain", async () => {
    const call = fakeCall(() => archiveReply([]))
    const result = await readArchive(archiveArgs({ publication: "https://www.Lenny.example/p/x" }), call)
    expect(call.requests).toEqual(["https://www.lenny.example/api/v1/archive?sort=new&limit=10"])
    expect(result.publication).toBe("www.lenny.example")
  })

  test("passes the account to the call and returns the label that was used", async () => {
    const call = fakeCall(() => archiveReply([]), "work")
    const result = await readArchive(archiveArgs({ account: "work" }), call)
    expect(call.calls).toEqual([{ account: "work", kind: "read" }])
    expect(result.account).toBe("work")
  })

  test("accepts the limits the schema allows and refuses the others", () => {
    expect(archiveArgs({ limit: 25 }).limit).toBe(25)
    expect(postReadInput.safeParse({ method: "archive", publication: "ann", limit: 26 }).success).toBe(false)
    expect(postReadInput.safeParse({ method: "archive", publication: "ann", limit: 0 }).success).toBe(false)
  })

  test("an empty page has no cursor even when Substack gives one", async () => {
    const call = fakeCall(() => archiveReply([], DATE_CURSOR))
    expect((await readArchive(archiveArgs(), call)).cursor).toBeNull()
  })

  test("a blank next cursor ends the pages", async () => {
    const call = fakeCall(() => ({ posts: [archiveItem(1)], nextCursor: "" }))
    expect((await readArchive(archiveArgs(), call)).cursor).toBeNull()
  })
})
