import { describe, expect, test } from "bun:test"
import { isFiniteNumber } from "../describe"
import { POST_STAT_NAMES, postStats } from "./published"

describe("postStats", () => {
  test("takes the twelve named numbers from the post", () => {
    const raw = Object.fromEntries(POST_STAT_NAMES.map((name, index) => [name, index]))
    expect(POST_STAT_NAMES).toHaveLength(12)
    expect(postStats({ id: 1, title: "x", ...raw })).toEqual(raw)
  })

  test("is empty for a post with none", () => {
    expect(postStats({ id: 1 })).toEqual({})
    expect(postStats({ id: 1, stats: {} })).toEqual({})
  })

  test("overlays the post's own stats object, which may add names and replace a named number", () => {
    expect(postStats({ views: 10, opens: 5, stats: { opens: 8, Custom_1: 3, restacks: 0 } })).toEqual({
      views: 10,
      opens: 8,
      Custom_1: 3,
      restacks: 0,
    })
  })

  test.each([
    ["a boolean", true],
    ["a numeric string", "12"],
    ["null", null],
    ["NaN", Number.NaN],
    ["infinity", Number.POSITIVE_INFINITY],
    ["an object", { value: 1 }],
    ["a list", [1]],
  ])("drops %s, named or nested", (_name, value) => {
    expect(postStats({ views: value, stats: { opens: value, other: value } })).toEqual({})
    expect(postStats({ views: 1, stats: { views: value } })).toEqual({ views: 1 })
  })

  test("keeps zero and negative numbers", () => {
    expect(postStats({ views: 0, stats: { net: -4.5 } })).toEqual({ views: 0, net: -4.5 })
  })

  test.each([
    ["starts with a digit", "1abc"],
    ["starts with an underscore", "_x"],
    ["holds a dash", "a-b"],
    ["holds a space", "a b"],
    ["is longer than 40 characters", `a${"b".repeat(40)}`],
    ["is empty", ""],
    ["is a prototype key", "__proto__"],
  ])("drops a nested name that %s", (_name, key) => {
    const raw = JSON.parse(`{"stats":{${JSON.stringify(key)}:1}}`)
    expect(postStats(raw)).toEqual({})
  })

  test("takes a nested name of 40 characters", () => {
    const key = `a${"b".repeat(39)}`
    expect(postStats({ stats: { [key]: 1 } })).toEqual({ [key]: 1 })
  })

  test("a name that Object has is an ordinary name", () => {
    const stats = postStats({ stats: { constructor: 2, toString: 3 } })
    expect(Object.hasOwn(stats, "constructor")).toBe(true)
    expect({ ...stats }).toEqual({ constructor: 2, toString: 3 })
  })

  test("ignores a stats that is not an object", () => {
    for (const stats of ["x", 5, null, [1, 2], true]) expect(postStats({ views: 1, stats })).toEqual({ views: 1 })
  })

  test("holds at most 40 numbers, the named ones first", () => {
    const nested = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`k${index}`, index]))
    const raw = Object.fromEntries(POST_STAT_NAMES.map((name) => [name, 1]))
    const stats = postStats({ ...raw, stats: nested })
    expect(Object.keys(stats)).toHaveLength(40)
    expect(Object.keys(stats).slice(0, 12)).toEqual([...POST_STAT_NAMES])
    expect(stats.k27).toBe(27)
    expect(stats.k28).toBeUndefined()
  })

  test("a named number is still replaced when the 40 are full", () => {
    const nested = Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`k${index}`, index]))
    const stats = postStats({ views: 1, stats: { ...nested, views: 99 } })
    expect(Object.keys(stats)).toHaveLength(40)
    expect(stats.views).toBe(99)
  })
})

describe("isFiniteNumber", () => {
  test("is true for numbers that are neither NaN nor infinite", () => {
    expect([0, -1, 1.5].every(isFiniteNumber)).toBe(true)
    expect([Number.NaN, Infinity, -Infinity, "1", null, undefined, true].some(isFiniteNumber)).toBe(false)
  })
})
