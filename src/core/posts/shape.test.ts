import { describe, expect, test } from "bun:test"
import { archiveItem } from "./posts.testing"
import { MAX_AUTHORS, MAX_NAME, MAX_PREVIEW, MAX_TITLE, postSchema, shapePost } from "./shape"

describe("shapePost", () => {
  test("shapes a whole item", () => {
    expect(shapePost(archiveItem(5))).toEqual({
      id: 5,
      title: "Post 5",
      subtitle: "About post 5",
      url: "https://ann.substack.com/p/post-5",
      date: "2026-12-04T18:41:55.342Z",
      audience: "everyone",
      type: "newsletter",
      authors: ["Ann Example"],
      words: 1200,
      preview: "The start of post 5.",
      counts: { comments: 3, reactions: 12, restacks: 1 },
      clipped: [],
    })
  })

  test("the result parses with postSchema", () => {
    expect(postSchema.safeParse(shapePost(archiveItem(5))).success).toBe(true)
  })

  test("gives null for what is missing or of another type, never throwing", () => {
    const post = shapePost({
      id: 8,
      title: 5,
      subtitle: "  ",
      canonical_url: 7,
      post_date: "not a date",
      audience: null,
      type: [],
      publishedBylines: "x",
      wordcount: -1,
      comment_count: 1.5,
      reaction_count: "3",
    })
    expect(post).toEqual({
      id: 8,
      title: null,
      subtitle: null,
      url: null,
      date: null,
      audience: null,
      type: null,
      authors: [],
      words: null,
      preview: null,
      counts: { comments: null, reactions: null, restacks: null },
      clipped: [],
    })
  })

  test("keeps only http and https links of a sensible length", () => {
    expect(shapePost(archiveItem(1, { canonical_url: "javascript:alert(1)" })).url).toBeNull()
    expect(shapePost(archiveItem(1, { canonical_url: "not a url" })).url).toBeNull()
    expect(shapePost(archiveItem(1, { canonical_url: `https://a.example/${"x".repeat(2000)}` })).url).toBeNull()
    expect(shapePost(archiveItem(1, { canonical_url: "http://a.example/p" })).url).toBe("http://a.example/p")
  })

  test("writes the date in UTC", () => {
    expect(shapePost(archiveItem(1, { post_date: "2026-12-04T20:00:00+02:00" })).date).toBe("2026-12-04T18:00:00.000Z")
  })

  test("puts every text on one line", () => {
    const post = shapePost(archiveItem(1, { title: "A\n\n  B\tC", truncated_body_text: "x\ny" }))
    expect(post.title).toBe("A B C")
    expect(post.preview).toBe("x y")
  })

  test("the preview is the description when there is no body text", () => {
    expect(shapePost(archiveItem(1, { truncated_body_text: "  ", description: "From description" })).preview).toBe(
      "From description",
    )
    expect(shapePost(archiveItem(1, { truncated_body_text: null, description: null })).preview).toBeNull()
  })

  test("leaves the preview out on request, and never lists it as clipped", () => {
    const post = shapePost(archiveItem(1, { truncated_body_text: "x".repeat(MAX_PREVIEW + 1) }), { preview: false })
    expect(post.preview).toBeNull()
    expect(post.clipped).toEqual([])
  })

  test("lists the authors that have a name", () => {
    const bylines = [{ name: "A" }, { name: " " }, { id: 1 }, null, { name: "B\nC" }]
    expect(shapePost(archiveItem(1, { publishedBylines: bylines })).authors).toEqual(["A", "B C"])
  })

  describe("clipping", () => {
    test("cuts each text and names it in order", () => {
      const long = "é".repeat(MAX_TITLE + 5)
      const post = shapePost(
        archiveItem(1, {
          title: long,
          subtitle: long,
          truncated_body_text: "p".repeat(MAX_PREVIEW + 1),
          audience: "a".repeat(41),
          type: "t".repeat(41),
        }),
      )
      expect(post.title).toBe("é".repeat(MAX_TITLE))
      expect(post.preview).toHaveLength(MAX_PREVIEW)
      expect(post.audience).toHaveLength(40)
      expect(post.clipped).toEqual(["title", "subtitle", "preview", "audience", "type"])
    })

    test("a text of exactly the limit is not cut", () => {
      expect(shapePost(archiveItem(1, { title: "a".repeat(MAX_TITLE) })).clipped).toEqual([])
    })

    test("cuts by code point", () => {
      const post = shapePost(archiveItem(1, { title: "😀".repeat(MAX_TITLE + 1) }))
      expect(Array.from(post.title ?? "")).toHaveLength(MAX_TITLE)
      expect(post.clipped).toEqual(["title"])
    })

    test("names authors when a name was cut or names were dropped", () => {
      const cut = shapePost(archiveItem(1, { publishedBylines: [{ name: "n".repeat(MAX_NAME + 1) }] }))
      expect(cut.authors[0]).toHaveLength(MAX_NAME)
      expect(cut.clipped).toEqual(["authors"])

      const many = Array.from({ length: MAX_AUTHORS + 1 }, (_, index) => ({ name: `Author ${index}` }))
      const dropped = shapePost(archiveItem(1, { publishedBylines: many }))
      expect(dropped.authors).toHaveLength(MAX_AUTHORS)
      expect(dropped.clipped).toEqual(["authors"])
    })
  })
})
