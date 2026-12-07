import { describe, expect, test } from "bun:test"
import { countWords } from "./text"

describe("countWords", () => {
  test("counts the words of English text", () => {
    expect(countWords("The quick brown fox jumps over the lazy dog.")).toBe(9)
    expect(countWords("It's a well-known fact: 3 or 4 people agree.")).toBeGreaterThanOrEqual(9)
  })

  test("counts no `#`, `-` or bare punctuation", () => {
    expect(countWords("## Head\n\n- one\n- two\n\n— … ! ?")).toBe(3)
    expect(countWords("# - * … — !")).toBe(0)
  })

  test("counts nothing for an empty text", () => {
    expect(countWords("")).toBe(0)
    expect(countWords(" \n\t ")).toBe(0)
  })

  test("counts the words of a Japanese sentence written without spaces", () => {
    const sentence = "今日は天気がいいので公園に散歩に行きました。"
    const tokens = sentence.split(/\s+/).filter((token) => token !== "")
    expect(tokens).toHaveLength(1)
    expect(countWords(sentence)).toBeGreaterThan(1)
    expect(countWords(sentence)).toBeGreaterThan(tokens.length)
  })
})
