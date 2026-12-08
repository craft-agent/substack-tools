import { describe, expect, test } from "bun:test"
import {
  canClose,
  canOpen,
  firstCodePoint,
  isFlankingPunctuation,
  isFlankingWhitespace,
  lastCodePoint,
} from "./flanking"

describe("flanking", () => {
  test("whitespace and punctuation are the parser's: ASCII punctuation, Unicode punctuation and symbols", () => {
    for (const character of [" ", "\t", "\n", "\u00a0", "\u3000", "\u2003"])
      expect(isFlankingWhitespace(character)).toBe(true)
    for (const character of ["a", "あ", "1"]) expect(isFlankingWhitespace(character)).toBe(false)
    for (const character of ["*", "(", "$", "^", "「", "」", "。", "€", "—"])
      expect(isFlankingPunctuation(character)).toBe(true)
    for (const character of ["a", "あ", "1", " "]) expect(isFlankingPunctuation(character)).toBe(false)
  })

  test("a run opens before a word, or before punctuation when a space or punctuation comes before it", () => {
    expect(canOpen(undefined, "a")).toBe(true)
    expect(canOpen("x", "a")).toBe(true)
    expect(canOpen(" ", "a")).toBe(true)
    expect(canOpen(" ", "「")).toBe(true)
    expect(canOpen("(", "「")).toBe(true)
    expect(canOpen("は", "「")).toBe(false)
    expect(canOpen(" ", " ")).toBe(false)
    expect(canOpen(" ", undefined)).toBe(false)
  })

  test("a run closes after a word, or after punctuation when a space or punctuation comes after it", () => {
    expect(canClose("a", undefined)).toBe(true)
    expect(canClose("a", "x")).toBe(true)
    expect(canClose("」", "。")).toBe(true)
    expect(canClose("」", " ")).toBe(true)
    expect(canClose("」", "な")).toBe(false)
    expect(canClose(".", "N")).toBe(false)
    expect(canClose(" ", "a")).toBe(false)
    expect(canClose(undefined, "a")).toBe(false)
  })

  test("the first and last code point of a text, whole when it is outside the plane", () => {
    expect(firstCodePoint("😀a")).toBe("😀")
    expect(lastCodePoint("a😀")).toBe("😀")
    expect(lastCodePoint("😀a")).toBe("a")
    expect(firstCodePoint("")).toBeUndefined()
    expect(lastCodePoint("")).toBeUndefined()
  })
})
