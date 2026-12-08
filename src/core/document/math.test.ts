import { describe, expect, test } from "bun:test"
import { parseMarkdown } from "./parser"

/** The `type` of every block token of `markdown`. */
const typesOf = (markdown: string): string[] => parseMarkdown(markdown).tokens.map((token) => token.type)

/** The `math_block` tokens of `markdown`. */
const mathOf = (markdown: string) => parseMarkdown(markdown).tokens.filter((token) => token.type === "math_block")

describe("the math_block rule", () => {
  test("makes one block token with its content, its place and its markup", () => {
    const [token] = mathOf("a\n\n$$\nx\n\ny\n$$\n\nb")
    expect(token).toMatchObject({ type: "math_block", content: "x\n\ny", map: [2, 7], block: true, markup: "$$" })
    expect(typesOf("a\n\n$$\nx\n\ny\n$$\n\nb")).toEqual([
      "paragraph_open",
      "inline",
      "paragraph_close",
      "math_block",
      "paragraph_open",
      "inline",
      "paragraph_close",
    ])
  })

  test("a block on one line holds what is between its delimiters", () => {
    expect(mathOf("$$ x $$")[0]).toMatchObject({ content: "x", map: [0, 1] })
    expect(mathOf("$$$$")[0]).toMatchObject({ content: "" })
  })

  test("a block that interrupts a paragraph leaves the paragraph whole and makes no token twice", () => {
    expect(typesOf("a\n$$\nx\n$$")).toEqual(["paragraph_open", "inline", "paragraph_close", "math_block"])
    expect(mathOf("a\n$$\nx\n$$")).toHaveLength(1)
  })

  test("a block in a quote holds its lines without the quote's marks", () => {
    expect(mathOf("> $$\n> x\n> y\n> $$")[0]).toMatchObject({ content: "x\ny" })
  })

  test("there is no block without a closing delimiter, or when indented as code", () => {
    expect(mathOf("$$\nx")).toHaveLength(0)
    expect(mathOf("    $$x$$")).toHaveLength(0)
  })

  test("a closing delimiter of a later block does not close an earlier one beyond its item", () => {
    expect(mathOf("- $$ a\n- b $$")).toHaveLength(0)
  })

  test("a dollar inside a line makes no block, and no inline math is read", () => {
    expect(typesOf("$a+b$")).toEqual(["paragraph_open", "inline", "paragraph_close"])
    expect(parseMarkdown("$a+b$").tokens[1]!.children!.map((token) => token.type)).toEqual(["text"])
  })
})
