import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { fakeCall } from "../substack/call.testing"
import { readArchive } from "./archive"
import {
  archiveArgs,
  BY_ID,
  LOOKUP,
  postBody,
  POST_ID,
  POST_URL,
  postWrapper,
  viewAnswers,
  viewArgs,
} from "./posts.testing"
import { readPost } from "./view"

/** The error `promise` rejects with; fails the test where it resolves. */
async function failure(promise: Promise<unknown>): Promise<ToolError> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  )
  if (!(error instanceof ToolError)) throw new Error(`Expected a ToolError, got ${String(error)}`)
  return error
}

describe("readPost requests", () => {
  test("a numeric id is read by id on substack.com, in one request", async () => {
    const call = fakeCall(viewAnswers(postWrapper(postBody())))
    const result = await readPost(viewArgs({ post: ` ${POST_ID} ` }), call)
    expect(call.requests).toEqual([BY_ID])
    expect(result).toMatchObject({ method: "view", account: "default" })
    expect(result.post.id).toBe(POST_ID)
  })

  test("a link on a Substack host is looked up by slug, then read by id", async () => {
    const call = fakeCall(viewAnswers(postWrapper(postBody())))
    await readPost(viewArgs(), call)
    expect(call.requests).toEqual([LOOKUP, BY_ID])
  })

  test("a link on a custom domain is looked up on that domain, then read by id on substack.com", async () => {
    const call = fakeCall(viewAnswers(postWrapper(postBody())))
    await readPost(viewArgs({ post: "https://www.Lenny.example/p/growth-2/comments?x=1" }), call)
    expect(call.requests).toEqual(["https://www.lenny.example/api/v1/posts/growth-2", BY_ID])
  })

  test("a link under open.substack.com/pub/ is looked up on the publication's host", async () => {
    const call = fakeCall(viewAnswers(postWrapper(postBody())))
    await readPost(viewArgs({ post: "https://open.substack.com/pub/ann/p/post-1?r=1" }), call)
    expect(call.requests).toEqual([LOOKUP, BY_ID])
  })

  test("a substack.com link carries the id and is read by id alone", async () => {
    const call = fakeCall(viewAnswers(postWrapper(postBody())))
    await readPost(viewArgs({ post: `https://substack.com/home/post/p-${POST_ID}` }), call)
    expect(call.requests).toEqual([BY_ID])
  })

  test("a slug is encoded as one path segment", async () => {
    const call = fakeCall(viewAnswers(postWrapper(postBody())))
    await readPost(viewArgs({ post: "https://ann.substack.com/p/caf%C3%A9-au-lait" }), call)
    expect(call.requests[0]).toBe("https://ann.substack.com/api/v1/posts/caf%C3%A9-au-lait")
  })

  test("however many requests it makes, a view is one counted call of kind read", async () => {
    const call = fakeCall(viewAnswers(postWrapper(postBody())))
    await readPost(viewArgs({ account: "work" }), call)
    expect(call.requests).toHaveLength(2)
    expect(call.calls).toEqual([{ account: "work", kind: "read" }])
  })

  test("the label that was used is the result's account", async () => {
    const call = fakeCall(viewAnswers(postWrapper(postBody())), "work")
    expect((await readPost(viewArgs(), call)).account).toBe("work")
  })
})

describe("readPost arguments", () => {
  const BAD = [
    "",
    "abc",
    "0",
    "1234567890123456",
    "https://ann.substack.com/archive",
    "https://substack.com/@ann",
    "file:///etc/passwd",
    "https://127.0.0.1/p/secret-slug",
    "https://localhost/p/secret-slug",
    "https://ann.substack.com/p/bad%E0%A4%A",
  ]

  test.each(BAD)("refuses the post %p before any call, without echoing it", async (post) => {
    const call = fakeCall(viewAnswers(postWrapper(postBody())))
    const error = await failure(readPost(viewArgs({ post }), call))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).toContain("`post`")
    if (post !== "") expect(error.message).not.toContain(post)
    expect(call.calls).toEqual([])
    expect(call.requests).toEqual([])
  })

  test("requires `post`", async () => {
    const call = fakeCall(viewAnswers(postWrapper(postBody())))
    const error = await failure(readPost(viewArgs({ post: undefined }), call))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).toContain("`post`")
    expect(call.calls).toEqual([])
  })

  test.each([{ publication: "ann" }, { query: "x" }, { limit: 5 }, { cursor: "abc" }])(
    "refuses %p, which `view` does not take, before any call",
    async (parts) => {
      const call = fakeCall(viewAnswers(postWrapper(postBody())))
      const error = await failure(readPost(viewArgs(parts), call))
      expect(error.code).toBe("invalid_argument")
      expect(error.message).toContain(`\`${Object.keys(parts)[0]}\``)
      expect(call.calls).toEqual([])
    },
  )

  test("`archive` refuses `post`", async () => {
    const call = fakeCall(() => ({ posts: [] }))
    const error = await failure(readArchive(archiveArgs({ post: POST_URL }), call))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).toContain("`post`")
    expect(call.calls).toEqual([])
  })
})

describe("readPost failures", () => {
  const unexpected = (error: ToolError): void => {
    expect(error.code).toBe("upstream_error")
    expect(error.details).toMatchObject({ reason: "unexpected_reply" })
  }

  test.each([
    ["not an object", "oops"],
    ["null", null],
    ["a list", []],
    ["without a post", { publication: {} }],
    ["with a post that is not an object", { post: "x" }],
    ["with a post without an id", { post: { title: "x" } }],
    ["with a post whose id is zero", { post: { id: 0 } }],
    ["with a post whose id is a string", { post: { id: "5" } }],
    ["with a post whose id is fractional", { post: { id: 1.5 } }],
  ])("the by-id reply %s is an upstream error", async (_name, wrapper) => {
    unexpected(await failure(readPost(viewArgs({ post: String(POST_ID) }), fakeCall(viewAnswers(wrapper)))))
    unexpected(await failure(readPost(viewArgs(), fakeCall(viewAnswers(wrapper)))))
  })

  test.each([
    ["not an object", "oops"],
    ["null", null],
    ["a list", []],
    ["without an id", { title: "x", body_html: "<p>Not read from here.</p>" }],
    ["with an id of zero", { id: 0 }],
    ["with an id that is a string", { id: "5" }],
    ["with an id that is fractional", { id: 1.5 }],
  ])(
    "the lookup reply %s is an upstream error after one request, the body never read from its host",
    async (_name, lookup) => {
      const call = fakeCall(viewAnswers(postWrapper(postBody()), lookup))
      unexpected(await failure(readPost(viewArgs(), call)))
      expect(call.requests).toEqual([LOOKUP])
    },
  )

  test("an error of the first request passes through unchanged", async () => {
    const thrown = new ToolError("not_found", "gone")
    const call = fakeCall(() => {
      throw thrown
    })
    expect(await failure(readPost(viewArgs(), call))).toBe(thrown)
    expect(call.requests).toEqual([LOOKUP])
  })

  test("an error of the second request passes through unchanged", async () => {
    const thrown = new ToolError("forbidden", "not yours")
    const call = fakeCall((url) => {
      if (url.pathname.includes("/by-id/")) throw thrown
      return postBody()
    })
    expect(await failure(readPost(viewArgs(), call))).toBe(thrown)
    expect(call.requests).toEqual([LOOKUP, BY_ID])
  })
})
