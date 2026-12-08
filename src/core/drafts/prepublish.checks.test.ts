import { describe, expect, test } from "bun:test"
import { ownCall } from "../substack/own-publication.testing"
import { prepublishArgs, prepublishReply } from "./drafts.testing"
import { readPrepublish } from "./prepublish"

/** What `prepublish` makes of a reply with `parts`. */
async function checked(parts: Record<string, unknown>) {
  return await readPrepublish(
    prepublishArgs(),
    ownCall(() => prepublishReply(parts)),
  )
}

describe("the checks of a reply", () => {
  test("a string is a check named by it, folded to one line and cut at 100", async () => {
    const result = await checked({ errors: ["  missing\n title ", "x".repeat(101)] })
    expect(result.errors).toEqual([
      { identifier: "missing title", details: {} },
      { identifier: "x".repeat(100), details: {} },
    ])
    expect(result.clipped).toEqual(["errors"])
  })

  test("an object is a check named by its identifier, with its other keys as details in the reply's order", async () => {
    const result = await checked({
      suggestions: [{ identifier: "add_tags", zeta: "z", count: 2, enabled: false, alpha: 1.5 }],
    })
    expect(result.suggestions).toEqual([
      { identifier: "add_tags", details: { zeta: "z", count: 2, enabled: false, alpha: 1.5 } },
    ])
    expect(Object.keys(result.suggestions[0]!.details)).toEqual(["zeta", "count", "enabled", "alpha"])
  })

  test.each([
    ["absent", {}],
    ["null", { identifier: null }],
    ["blank", { identifier: " \n" }],
    ["a number", { identifier: 3 }],
    ["an object", { identifier: { a: 1 } }],
  ])("an object whose identifier is %s has none", async (_name, entry) => {
    const result = await checked({ errors: [{ ...entry, note: "n" }] })
    expect(result.errors).toEqual([{ identifier: null, details: { note: "n" } }])
  })

  test("an identifier is folded and cut at 100", async () => {
    const result = await checked({ errors: [{ identifier: `a\n${"b".repeat(150)}` }] })
    expect(result.errors[0]!.identifier).toBe(`a ${"b".repeat(98)}`)
    expect(result.clipped).toEqual(["errors"])
  })

  test("details keep only keys that read as a name, and text, finite numbers and booleans", async () => {
    const result = await checked({
      errors: [
        {
          identifier: "x",
          good_1: "a",
          "1bad": "b",
          "bad key": "c",
          _under: "d",
          [`k${"a".repeat(40)}`]: "too long",
          nested: { a: 1 },
          list: [1],
          nothing: null,
          nan: Number.NaN,
          huge: Number.POSITIVE_INFINITY,
          zero: 0,
          no: false,
        },
      ],
    })
    expect(result.errors[0]!.details).toEqual({ good_1: "a", zero: 0, no: false })
  })

  test("a name of 40 characters is kept", async () => {
    const name = `k${"a".repeat(39)}`
    expect((await checked({ errors: [{ [name]: 1 }] })).errors[0]!.details).toEqual({ [name]: 1 })
  })

  test("a text in details is folded and cut at 300, and the list is named in `clipped`", async () => {
    const result = await checked({ suggestions: [{ identifier: "x", text: `a\n${"b".repeat(400)}` }] })
    expect(result.suggestions[0]!.details.text).toBe(`a ${"b".repeat(298)}`)
    expect(result.clipped).toEqual(["suggestions"])
  })

  test("details hold at most 10 keys, the first ten in the reply's order", async () => {
    const entry = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`key${index}`, index]))
    const result = await checked({ errors: [entry] })
    expect(Object.keys(result.errors[0]!.details)).toEqual(Array.from({ length: 10 }, (_, index) => `key${index}`))
  })

  test("the identifier key is never a detail, and other entries are dropped", async () => {
    const result = await checked({
      errors: [null, 5, true, [], [{ identifier: "x" }], { identifier: "kept" }, undefined],
    })
    expect(result.errors).toEqual([{ identifier: "kept", details: {} }])
    expect(result.clipped).toEqual([])
  })
})

describe("the lists of a reply", () => {
  test("each keeps at most 50 checks and is named in `clipped` when cut", async () => {
    const many = Array.from({ length: 51 }, (_, index) => ({ identifier: `check_${index}` }))
    const result = await checked({ errors: many, suggestions: many.slice(0, 50) })
    expect(result.errors).toHaveLength(50)
    expect(result.errors[49]!.identifier).toBe("check_49")
    expect(result.suggestions).toHaveLength(50)
    expect(result.clipped).toEqual(["errors"])
  })

  test("both lists are named in `clipped` in that order", async () => {
    const many = Array.from({ length: 60 }, () => "x")
    expect((await checked({ errors: many, suggestions: many })).clipped).toEqual(["errors", "suggestions"])
  })

  test.each([
    ["absent", undefined],
    ["null", null],
    ["an object", { identifier: "x" }],
    ["text", "x"],
    ["a number", 2],
  ])("a list that is %s gives none", async (_name, value) => {
    const result = await checked({ errors: value, suggestions: value })
    expect(result.errors).toEqual([])
    expect(result.suggestions).toEqual([])
    expect(result.clipped).toEqual([])
  })

  test("a reply without `errors` gives the suggestions it has", async () => {
    const result = await readPrepublish(
      prepublishArgs(),
      ownCall(() => ({ suggestions: [{ identifier: "add_subtitle" }] })),
    )
    expect(result.errors).toEqual([])
    expect(result.suggestions).toEqual([{ identifier: "add_subtitle", details: {} }])
  })

  test("an error is kept apart from a suggestion", async () => {
    const result = await checked({ errors: [{ identifier: "no_title" }], suggestions: [{ identifier: "add_tags" }] })
    expect(result.errors.map((check) => check.identifier)).toEqual(["no_title"])
    expect(result.suggestions.map((check) => check.identifier)).toEqual(["add_tags"])
  })
})
