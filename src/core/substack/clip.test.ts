import { describe, expect, test } from "bun:test"
import { clipCodePoints, oneLine } from "./clip"

describe("clipCodePoints", () => {
  test("leaves a text within the limit as it is", () => {
    expect(clipCodePoints("abc", 3)).toEqual({ text: "abc", cut: false })
    expect(clipCodePoints("", 0)).toEqual({ text: "", cut: false })
  })

  test("cuts by code point without an ellipsis", () => {
    expect(clipCodePoints("abcdef", 4)).toEqual({ text: "abcd", cut: true })
  })

  test("never splits a surrogate pair", () => {
    expect(clipCodePoints("a😀b😀", 2)).toEqual({ text: "a😀", cut: true })
    expect(clipCodePoints("😀😀", 2)).toEqual({ text: "😀😀", cut: false })
  })
})

describe("oneLine", () => {
  test("turns every run of whitespace into one space and trims", () => {
    expect(oneLine("  a \n\n b\t\tc  ")).toBe("a b c")
    expect(oneLine(" \n ")).toBe("")
  })
})
