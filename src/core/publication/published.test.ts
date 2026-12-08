import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { fakeCall } from "../substack/call.testing"
import { PROFILE_URL } from "../substack/client"
import { UNTRUSTED_NOTE } from "../substack/clip"
import { toolError } from "../substack/client.testing"
import { membership, ownMembership, ownProfile, profileWith } from "../substack/own-publication.testing"
import { archiveItem } from "../posts/posts.testing"
import {
  FIRST_PAGE,
  pageUrl,
  publicationCall,
  publishedArgs,
  publishedItem,
  publishedReply,
} from "./publication.testing"
import { readPublished } from "./published"
import { publicationReadInput, publicationReadOutput } from "./schemas"

describe("readPublished", () => {
  test("asks the profile, then the first page newest first, as one read", async () => {
    const call = publicationCall(() => publishedReply([publishedItem(3), publishedItem(2)]))
    const result = await readPublished(publishedArgs(), call)
    expect(call.requests).toEqual([PROFILE_URL, FIRST_PAGE])
    expect(call.calls).toEqual([{ account: undefined, kind: "read" }])
    expect(result).toMatchObject({
      method: "published",
      account: "default",
      publication: { name: "Ann's Letter", host: "ann.substack.com", role: "admin" },
      total: 2,
      total_capped: false,
      cursor: null,
      note: UNTRUSTED_NOTE,
    })
    expect(result.posts.map((post) => post.id)).toEqual([3, 2])
  })

  test("a custom domain changes the host that is named, never the host that is asked", async () => {
    const profile = profileWith([ownMembership({}, { custom_domain: "www.ann.example" })])
    const call = publicationCall(() => publishedReply([publishedItem(1)]), profile)
    const result = await readPublished(publishedArgs(), call)
    expect(call.requests).toEqual([PROFILE_URL, FIRST_PAGE])
    expect(result.publication.host).toBe("www.ann.example")
  })

  test("a post carries what an archive item does, with its numbers", async () => {
    const call = publicationCall(() => publishedReply([publishedItem(3)]))
    const [post] = (await readPublished(publishedArgs(), call)).posts
    expect(post).toEqual({
      id: 3,
      title: "Post 3",
      subtitle: "About post 3",
      url: "https://ann.substack.com/p/post-3",
      date: "2026-12-04T18:41:55.342Z",
      audience: "everyone",
      type: "newsletter",
      authors: ["Ann Example"],
      words: 1200,
      preview: "The start of post 3.",
      counts: { comments: 3, reactions: 12, restacks: 1 },
      clipped: [],
      stats: { views: 120, opens: 80 },
    })
  })

  test("a post without numbers has an empty stats, and a long title is clipped as in the archive", async () => {
    const call = publicationCall(() => publishedReply([archiveItem(1, { title: "t".repeat(400) })]))
    const [post] = (await readPublished(publishedArgs(), call)).posts
    expect(post!.stats).toEqual({})
    expect(post!.clipped).toEqual(["title"])
  })

  test("a page with no posts is empty and has no cursor", async () => {
    const result = await readPublished(
      publishedArgs(),
      publicationCall(() => publishedReply([])),
    )
    expect(result).toMatchObject({ posts: [], total: 0, cursor: null })
  })

  test("passes the account to the call and returns the label that was used", async () => {
    const call = publicationCall(() => publishedReply([]), ownProfile(), "work")
    const result = await readPublished(publishedArgs({ account: "work" }), call)
    expect(call.calls).toEqual([{ account: "work", kind: "read" }])
    expect(result.account).toBe("work")
  })

  test("reads the primary publication of the account's own", async () => {
    const profile = profileWith([membership(1), membership(2, { is_primary: true })], {
      primaryPublication: { id: 2 },
    })
    const call = publicationCall(() => publishedReply([]), profile)
    const result = await readPublished(publishedArgs(), call)
    expect(call.requests[1]).toStartWith("https://letter2.substack.com/api/v1/post_management/published?")
    expect(result.publication).toEqual({ name: "Letter 2", host: "letter2.substack.com", role: "admin" })
  })

  test("the result parses with the output schema", async () => {
    const call = publicationCall(
      () => publishedReply([publishedItem(3), publishedItem(2)], { total: 40 }),
      ownProfile(),
    )
    const result = await readPublished(publishedArgs({ limit: 2 }), call)
    expect(result.cursor).not.toBeNull()
    expect(publicationReadOutput.safeParse(result).success).toBe(true)
  })
})

describe("readPublished's limit", () => {
  test("asks for 20 posts by default and for the limit that is given", async () => {
    const call = publicationCall(() => publishedReply([]))
    await readPublished(publishedArgs(), call)
    await readPublished(publishedArgs({ limit: 7 }), call)
    await readPublished(publishedArgs({ limit: 50 }), call)
    expect(call.requests.filter((url) => url !== PROFILE_URL)).toEqual([pageUrl(0, 20), pageUrl(0, 7), pageUrl(0, 50)])
  })

  test("the schema takes 50 and refuses 51, 0 and a fraction", () => {
    const parse = (limit: number) => publicationReadInput.safeParse({ method: "published", limit }).success
    expect([parse(1), parse(50)]).toEqual([true, true])
    expect([parse(51), parse(0), parse(2.5)]).toEqual([false, false, false])
  })
})

describe("readPublished's total", () => {
  test.each([
    ["a count", 57, 57],
    ["zero", 0, 0],
    ["absent", undefined, null],
    ["negative", -1, null],
    ["a fraction", 1.5, null],
    ["text", "57", null],
    ["null", null, null],
  ])("is %s", async (_name, total, expected) => {
    const call = publicationCall(() => publishedReply([publishedItem(1)], { total }))
    expect((await readPublished(publishedArgs(), call)).total).toBe(expected as number | null)
  })

  test.each([
    ["true", true, true],
    ["false", false, false],
    ["absent", undefined, null],
    ["text", "true", null],
    ["a number", 1, null],
    ["null", null, null],
  ])("total_capped is %s", async (_name, isCapped, expected) => {
    const call = publicationCall(() => publishedReply([publishedItem(1)], { isCapped }))
    expect((await readPublished(publishedArgs(), call)).total_capped).toBe(expected as boolean | null)
  })
})

describe("readPublished's failures", () => {
  test.each([
    ["not an object", "posts"],
    ["null", null],
    ["a list", []],
    ["without posts", { total: 0 }],
    ["with posts that are no list", { posts: {} }],
    ["with a post that is no object", { posts: [null] }],
    ["with a post without an id", { posts: [publishedItem(1), { title: "x" }] }],
    ["with a post whose id is 0", { posts: [{ id: 0 }] }],
    ["with a post whose id is text", { posts: [{ id: "4" }] }],
  ])("a reply %s is an upstream_error naming the publication", async (_name, reply) => {
    const call = publicationCall(() => reply)
    const error = await toolError(readPublished(publishedArgs(), call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toEqual({ reason: "unexpected_reply" })
    expect(error.message).toContain("ann.substack.com")
    expect(call.requests).toEqual([PROFILE_URL, FIRST_PAGE])
  })

  test("a ToolError of the page passes through, after the profile", async () => {
    const failure = new ToolError("rate_limited", "wait", { details: { retry_at: "2026-12-08T00:00:00.000Z" } })
    const call = publicationCall(() => {
      throw failure
    })
    expect(await toolError(readPublished(publishedArgs(), call))).toBe(failure)
    expect(call.requests).toEqual([PROFILE_URL, FIRST_PAGE])
  })

  test("a ToolError of the profile passes through, and the page is not asked for", async () => {
    const failure = new ToolError("unauthenticated", "no session", { details: { reason: "refused" } })
    const call = fakeCall(() => {
      throw failure
    })
    expect(await toolError(readPublished(publishedArgs(), call))).toBe(failure)
    expect(call.requests).toEqual([PROFILE_URL])
  })
})
