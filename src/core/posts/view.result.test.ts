import { describe, expect, test } from "bun:test"
import { fakeCall } from "../substack/call.testing"
import { UNTRUSTED_NOTE } from "../substack/clip"
import { postBody, postWrapper, viewAnswers, viewArgs } from "./posts.testing"
import { postReadOutput } from "./schemas"
import { readPost } from "./view"

/** What a view of a post with `post`'s keys and the wrapper's `parts` returns. */
function view(post: Record<string, unknown> = {}, parts: Record<string, unknown> = {}) {
  return readPost(viewArgs(), fakeCall(viewAnswers(postWrapper(postBody(post), parts))))
}

/** A body of `count` links, each to its own address. */
function linkBody(count: number): string {
  return Array.from(
    { length: count },
    (_, index) => `<p><a href="https://e.example/${index}">link ${index}</a></p>`,
  ).join("")
}

describe("readPost result", () => {
  test("holds the post without its preview, the text and links of its body, and the note", async () => {
    const result = await view()
    expect(result).toMatchObject({
      method: "view",
      note: UNTRUSTED_NOTE,
      text: "## Head\n\nHello link",
      links: ["https://e.example/x"],
      body: "full",
      paywall: null,
      clipped: [],
    })
    expect(result.post).toMatchObject({ title: "Post 218578359", preview: null, audience: "everyone", words: 1200 })
  })

  test("parses with postReadOutput", async () => {
    expect(postReadOutput.safeParse(await view()).success).toBe(true)
    expect(
      postReadOutput.safeParse(await view({ audience: "only_paid" }, { subscription: { membership_state: "x" } }))
        .success,
    ).toBe(true)
  })

  test("names the publication on one line, cut at 100 code points", async () => {
    expect((await view()).publication_name).toBe("Ann's Newsletter")
    expect((await view({}, { publication: { name: " Ann's \n  Newsletter " } })).publication_name).toBe(
      "Ann's Newsletter",
    )
    const long = await view({}, { publication: { name: "n".repeat(150) } })
    expect(long.publication_name).toBe("n".repeat(100))
    expect(long.clipped).toEqual(["publication_name"])
  })

  test.each([
    ["missing", {}],
    ["not an object", { publication: "Ann" }],
    ["without a name", { publication: { id: 1 } }],
    ["with a name that is not a string", { publication: { name: 7 } }],
    ["with a blank name", { publication: { name: "  \n " } }],
  ])("the publication name is null when the publication is %s", async (_name, parts) => {
    expect((await view({}, { publication: undefined, ...parts })).publication_name).toBeNull()
  })
})

describe("readPost subscription", () => {
  test("is the membership in Substack's own words", async () => {
    expect((await view({}, { subscription: { membership_state: "paid_subscriber" } })).subscription).toBe(
      "paid_subscriber",
    )
  })

  test("is on one line and cut at 40 code points", async () => {
    expect((await view({}, { subscription: { membership_state: " paid \n member " } })).subscription).toBe(
      "paid member",
    )
    const long = await view({}, { subscription: { membership_state: "m".repeat(60) } })
    expect(long.subscription).toBe("m".repeat(40))
    expect(long.clipped).toEqual(["subscription"])
  })

  test.each([
    ["absent", {}],
    ["not an object", { subscription: "paid" }],
    ["without a state", { subscription: {} }],
    ["with a state that is not a string", { subscription: { membership_state: 3 } }],
    ["with a blank state", { subscription: { membership_state: "   " } }],
  ])("is null when the subscription is %s", async (_name, parts) => {
    expect((await view({}, parts)).subscription).toBeNull()
  })
})

describe("readPost body", () => {
  test.each([
    ["empty", ""],
    ["blank", " \n "],
    ["null", null],
    ["missing", undefined],
    ["without text", "<div><script>x()</script><button>Subscribe</button></div>"],
  ])("a body that is %s gives the post's preview as the text", async (_name, body_html) => {
    const result = await view({ body_html })
    expect(result).toMatchObject({ body: "preview", text: "The start of post 218578359.", links: [], clipped: [] })
  })

  test("falls back to the description, then to nothing, for the preview", async () => {
    const described = await view({ body_html: "", truncated_body_text: " ", description: "A  short\n description" })
    expect(described).toMatchObject({ body: "preview", text: "A short description" })
    const bare = await view({ body_html: "", truncated_body_text: null, description: null })
    expect(bare).toMatchObject({ body: "preview", text: "", links: [] })
  })

  test("cuts a long preview at 30,000 code points", async () => {
    const result = await view({ body_html: "", truncated_body_text: "p".repeat(31_000) })
    expect(result.text).toHaveLength(30_000)
    expect(result.clipped).toEqual(["text"])
  })

  test("cuts the text at 30,000 code points and says so", async () => {
    const result = await view({ body_html: `<p>${"word ".repeat(8000)}</p>` })
    expect(result.text).toHaveLength(30_000)
    expect(result.clipped).toEqual(["text"])
  })

  test("keeps 30 links and says so when there are more", async () => {
    const exact = await view({ body_html: linkBody(30) })
    expect(exact.links).toHaveLength(30)
    expect(exact.clipped).toEqual([])
    const more = await view({ body_html: linkBody(40) })
    expect(more.links).toEqual(Array.from({ length: 30 }, (_, index) => `https://e.example/${index}`))
    expect(more.clipped).toEqual(["links"])
  })

  test("lists what was cut in a fixed order", async () => {
    const result = await view(
      { body_html: `<p>${"word ".repeat(8000)}</p>${linkBody(31)}` },
      { publication: { name: "n".repeat(101) }, subscription: { membership_state: "m".repeat(41) } },
    )
    expect(result.clipped).toEqual(["publication_name", "subscription", "text", "links"])
  })

  test("the post's own cuts stay inside `post`", async () => {
    const result = await view({ title: "t".repeat(400) })
    expect(result.post.clipped).toEqual(["title"])
    expect(result.clipped).toEqual([])
  })
})
