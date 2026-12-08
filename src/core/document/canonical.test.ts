import { describe, expect, test } from "bun:test"
import { canonicalJson, sameJson } from "./canonical"

describe("canonicalJson", () => {
  test("sorts the keys of an object", () => {
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}')
  })

  test("sorts nested objects, also inside arrays, and keeps the order of arrays", () => {
    expect(canonicalJson({ z: [{ y: 1, x: 2 }, 3, 1], a: { d: null, c: true } })).toBe(
      '{"a":{"c":true,"d":null},"z":[{"x":2,"y":1},3,1]}',
    )
  })

  test("sorts by code unit, so capitals come before lower case", () => {
    expect(canonicalJson({ b: 1, B: 2, a: 3 })).toBe('{"B":2,"a":3,"b":1}')
  })

  test("writes unicode as it is", () => {
    expect(canonicalJson({ キー: "値", a: "é" })).toBe('{"a":"é","キー":"値"}')
  })

  test("skips members that are undefined", () => {
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}')
  })

  test("writes scalars", () => {
    expect(canonicalJson("x")).toBe('"x"')
    expect(canonicalJson(null)).toBe("null")
    expect(canonicalJson(undefined)).toBe("null")
  })
})

describe("sameJson", () => {
  test("is true whatever the order of the keys", () => {
    expect(sameJson({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 })).toBe(true)
  })

  test("is false for another value, another type or another order of an array", () => {
    expect(sameJson({ a: 1 }, { a: 2 })).toBe(false)
    expect(sameJson({ a: 1 }, { a: "1" })).toBe(false)
    expect(sameJson([1, 2], [2, 1])).toBe(false)
    expect(sameJson(null, 0)).toBe(false)
    expect(sameJson({ a: null }, {})).toBe(false)
  })
})
