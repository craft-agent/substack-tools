import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { postRef } from "./refs"

const ID = 218578359

/** The error `postRef` throws for `value`; fails the test where it returns. */
function refusal(value: string): ToolError {
  try {
    postRef(value)
  } catch (error) {
    if (error instanceof ToolError) return error
    throw error
  }
  throw new Error("The value was accepted.")
}

describe("postRef", () => {
  test("a numeric id, trimmed", () => {
    expect(postRef("218578359")).toEqual({ id: ID })
    expect(postRef(" 218578359 ")).toEqual({ id: ID })
    expect(postRef("999999999999999")).toEqual({ id: 999_999_999_999_999 })
  })

  test("a post's URL on a Substack or custom domain, whatever follows its slug", () => {
    const named = { host: "post.substack.com", slug: "slug-3" }
    for (const url of [
      "https://post.substack.com/p/slug-3",
      "https://post.substack.com/p/slug-3?utm=1#x",
      "https://post.substack.com/p/slug-3/comments",
      "http://POST.substack.com./p/slug-3/",
    ]) {
      expect(postRef(url)).toEqual(named)
    }
  })

  test("keeps `www.` on a custom domain, in lower case", () => {
    expect(postRef("https://www.LennysNewsletter.com/p/growth")).toEqual({
      host: "www.lennysnewsletter.com",
      slug: "growth",
    })
  })

  test("a link under open.substack.com/pub/ names the publication in its path", () => {
    expect(postRef("https://open.substack.com/pub/lenny/p/growth?r=1")).toEqual({
      host: "lenny.substack.com",
      slug: "growth",
    })
  })

  test("a substack.com link carries the id", () => {
    for (const url of [
      "https://substack.com/home/post/p-218578359",
      "https://substack.com/@ann/p-218578359",
      "https://substack.com/inbox/post/218578359",
      "https://www.substack.com/home/post/p-218578359",
      "https://substack.com/home/post/p-218578359?r=1#c",
    ]) {
      expect(postRef(url)).toEqual({ id: ID })
    }
  })

  test("decodes a percent-encoded slug", () => {
    expect(postRef("https://post.substack.com/p/caf%C3%A9-au-lait")).toEqual({
      host: "post.substack.com",
      slug: "café-au-lait",
    })
  })

  test("takes a slug of exactly 300 characters", () => {
    const slug = "a".repeat(300)
    expect(postRef(`https://post.substack.com/p/${slug}`)).toEqual({ host: "post.substack.com", slug })
  })

  const refused = [
    "",
    "   ",
    "abc",
    "0",
    "000",
    "1234567890123456",
    "https://post.substack.com/archive",
    "https://post.substack.com",
    "https://substack.com/@ann",
    "https://substack.com/home",
    "https://substack.com/home/post/p-0",
    "https://substack.com/inbox/post/abc",
    "file:///etc/passwd",
    "ftp://post.substack.com/p/x",
    "https://127.0.0.1/p/x",
    "https://localhost/p/x",
    "https://[::1]/p/x",
    "https://post.substack.com/p/",
    "https://post.substack.com/p",
    "https://open.substack.com/pub/lenny",
    "https://open.substack.com/pub/lenny/archive",
    "https://open.substack.com/p/growth",
    "https://open.substack.com/pub/not.a.name/p/growth",
    "https://api.substack.com/p/x",
    `https://post.substack.com/p/${"a".repeat(301)}`,
    "https://post.substack.com/p/%E0%A4%A",
    "https://post.substack.com/p/a%2Fb",
    "https://post.substack.com/p/a%20b",
    "https://post.substack.com/p/a%3Fb",
  ]

  test.each(refused)("refuses %p as `invalid_argument` naming `post`, without echoing it", (value) => {
    const error = refusal(value)
    expect(error.code).toBe("invalid_argument")
    expect(error.message).toContain("`post`")
    expect(error.message).not.toContain("publication's name")
    expect(error.message).not.toContain("`publication`")
    if (value.trim() !== "") expect(error.message).not.toContain(value.trim())
  })

  test("says what is accepted", () => {
    const { message } = refusal("abc")
    for (const accepted of [
      "numeric id",
      "https://<publication>/p/<slug>",
      "open.substack.com/pub/<name>/p/",
      "p-<id>",
    ]) {
      expect(message).toContain(accepted)
    }
  })

  test("a substack.com link without an id says to give the post's own URL", () => {
    expect(refusal("https://substack.com/@ann").message).toContain("carries no post id")
  })
})
