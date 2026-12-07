import { describe, expect, test } from "bun:test"
import { fakeCall } from "../substack/call.testing"
import { postBody, postWrapper, viewAnswers, viewArgs } from "./posts.testing"
import { bodyText, countWords } from "./text"
import { readPost } from "./view"

/** What a view of a post with `post`'s keys returns. */
function view(post: Record<string, unknown>) {
  return readPost(viewArgs(), fakeCall(viewAnswers(postWrapper(postBody(post)))))
}

/** A body of `count` English words, one paragraph. */
function words(count: number): string {
  return `<p>${"word ".repeat(count)}</p>`
}

/** A sentence in Japanese, written without spaces. */
const SENTENCE = "今日は天気がいいので公園に散歩に行きました。"

describe("readPost paywall", () => {
  test.each([
    ["everyone", { audience: "everyone" }],
    ["absent", { audience: undefined }],
    ["null", { audience: null }],
  ])("is null for a post whose audience is %s", async (_name, parts) => {
    expect((await view({ ...parts, wordcount: 1000, body_html: words(10) })).paywall).toBeNull()
  })

  test("a paid post with a short body ends at the paywall, with both numbers", async () => {
    const result = await view({ audience: "only_paid", wordcount: 1200, body_html: words(100) })
    expect(result.paywall).toEqual({ ends_at_paywall: true, words_received: 100, words: 1200 })
    expect(result.body).toBe("full")
  })

  test("a paid post read in full does not end at the paywall", async () => {
    const result = await view({ audience: "only_paid", wordcount: 1200, body_html: words(1200) })
    expect(result.paywall).toEqual({ ends_at_paywall: false, words_received: 1200, words: 1200 })
  })

  test("a body a little short of the count still counts as the whole post", async () => {
    expect(
      (await view({ audience: "only_paid", wordcount: 1000, body_html: words(900) })).paywall?.ends_at_paywall,
    ).toBe(false)
    expect(
      (await view({ audience: "only_paid", wordcount: 1000, body_html: words(899) })).paywall?.ends_at_paywall,
    ).toBe(true)
  })

  test("counts the words before the text is cut at 30,000 characters", async () => {
    const result = await view({ audience: "founding", wordcount: 8000, body_html: words(8000) })
    expect(result.text).toHaveLength(30_000)
    expect(result.clipped).toEqual(["text"])
    expect(result.paywall).toEqual({ ends_at_paywall: false, words_received: 8000, words: 8000 })
  })

  test.each([
    ["missing", undefined],
    ["null", null],
    ["zero", 0],
    ["a string", "1200"],
    ["fractional", 12.5],
  ])("cannot tell when the word count is %s", async (_name, wordcount) => {
    const result = await view({ audience: "only_paid", wordcount, body_html: words(100) })
    expect(result.paywall).toEqual({ ends_at_paywall: null, words_received: 100, words: null })
  })

  test("a paid post whose body is only a preview counts the preview's words", async () => {
    const result = await view({
      audience: "only_paid",
      wordcount: 1200,
      body_html: "",
      truncated_body_text: "one two three",
    })
    expect(result).toMatchObject({
      body: "preview",
      paywall: { ends_at_paywall: true, words_received: 3, words: 1200 },
    })
  })

  test("a paid post in Japanese read in full does not end at the paywall", async () => {
    const body_html = `<p>${SENTENCE.repeat(200)}</p>`
    const text = bodyText(body_html).text
    const received = countWords(text)
    expect(received).toBeGreaterThan(text.split(/\s+/).length)
    const result = await view({ audience: "only_paid", wordcount: received + 2, body_html })
    expect(result.paywall).toEqual({ ends_at_paywall: false, words_received: received, words: received + 2 })
  })

  test("a paid post in Japanese cut at the paywall ends at it", async () => {
    const full = countWords(bodyText(`<p>${SENTENCE.repeat(300)}</p>`).text)
    const result = await view({ audience: "only_paid", wordcount: full, body_html: `<p>${SENTENCE.repeat(100)}</p>` })
    expect(result.paywall?.ends_at_paywall).toBe(true)
  })
})
