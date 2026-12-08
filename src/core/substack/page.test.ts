import { describe, expect, test } from "bun:test"
import { MAX_CURSOR_LENGTH } from "./cursor"
import { accountArgument, accountResult, cursorArgument, cursorResult, limitArgument } from "./page"

describe("accountArgument and accountResult", () => {
  test("the argument is an optional string, the result a required one", () => {
    const argument = accountArgument()
    expect(argument.safeParse(undefined).success).toBe(true)
    expect(argument.safeParse("work").success).toBe(true)
    expect(argument.safeParse(1).success).toBe(false)
    expect(accountResult.safeParse("work").success).toBe(true)
    expect(accountResult.safeParse(undefined).success).toBe(false)
  })

  test("say what the posts and inbox reads have always said", () => {
    expect(accountArgument().description).toBe("The account's label; may be left out while only one account is set up.")
    expect(accountResult.description).toBe("The label of the account that read.")
  })
})

describe("limitArgument", () => {
  const limit = limitArgument(10, 25, "Method `archive`: ")

  test("is optional and bounded from 1 to the largest", () => {
    expect(limit.safeParse(undefined).success).toBe(true)
    expect(limit.safeParse(1).success).toBe(true)
    expect(limit.safeParse(25).success).toBe(true)
    for (const bad of [0, 26, 1.5, "5"]) expect(limit.safeParse(bad).success).toBe(false)
  })

  test("says the default and the largest after the prefix", () => {
    expect(limit.description).toBe(
      "Method `archive`: Most items in the page, 10 by default and 25 at most; a page may hold fewer with more to come.",
    )
    expect(limitArgument(5, 6).description?.startsWith("Most items")).toBe(true)
  })
})

describe("cursorArgument", () => {
  test("is an optional string of at most the cursor length", () => {
    const cursor = cursorArgument("Method `archive`: ")
    expect(cursor.safeParse(undefined).success).toBe(true)
    expect(cursor.safeParse("a".repeat(MAX_CURSOR_LENGTH)).success).toBe(true)
    expect(cursor.safeParse("a".repeat(MAX_CURSOR_LENGTH + 1)).success).toBe(false)
    expect(cursor.description?.startsWith("Method `archive`: The `cursor`")).toBe(true)
  })
})

describe("cursorResult", () => {
  test("is a string or null", () => {
    expect(cursorResult.safeParse(null).success).toBe(true)
    expect(cursorResult.safeParse("x").success).toBe(true)
    expect(cursorResult.safeParse(undefined).success).toBe(false)
  })
})
