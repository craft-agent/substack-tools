import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { MASK, maskError, maskValue } from "./mask"

const SECRET = "fake-secret-0123456789"
const SECRETS = [SECRET]

describe("maskValue", () => {
  test("masks strings, array items, nested arrays, object values and object keys", () => {
    const input: Record<string, unknown> = {
      [`key-${SECRET}`]: `v ${SECRET}`,
      list: [`a ${SECRET}`, [`b ${SECRET}`, { deep: `c ${SECRET}` }]],
    }
    expect(maskValue(input, SECRETS)).toEqual({
      [`key-${MASK}`]: `v ${MASK}`,
      list: [`a ${MASK}`, [`b ${MASK}`, { deep: `c ${MASK}` }]],
    })
  })

  test("passes numbers, booleans, null and undefined through", () => {
    const input = { n: 1, t: true, f: false, z: null, u: undefined }
    expect(maskValue(input, SECRETS)).toEqual(input)
    expect(maskValue(7, SECRETS)).toBe(7)
    expect(maskValue(null, SECRETS)).toBeNull()
    expect(maskValue(undefined, SECRETS)).toBeUndefined()
    expect(maskValue(`x ${SECRET}`, SECRETS)).toBe(`x ${MASK}`)
  })

  test("never changes its input, a frozen one included", () => {
    const input = Object.freeze({ a: Object.freeze([`x ${SECRET}`]), [SECRET]: `y ${SECRET}` })
    const output = maskValue(input, SECRETS)
    expect(input.a[0]).toBe(`x ${SECRET}`)
    expect(input[SECRET]).toBe(`y ${SECRET}`)
    expect(output).not.toBe(input)
    expect(output.a).not.toBe(input.a)
  })

  test("copies a class instance as a plain object of its own properties", () => {
    class Holder {
      value = `v ${SECRET}`
    }
    const output = maskValue(new Holder(), SECRETS)
    expect(Object.getPrototypeOf(output)).toBe(Object.prototype)
    expect(output).toEqual({ value: `v ${MASK}` })
  })

  test("returns bytes as they are", () => {
    const bytes = new Uint8Array([1, 2, 3])
    expect(maskValue(bytes, SECRETS)).toBe(bytes)
  })
})

describe("maskError", () => {
  test("a ToolError keeps its code, has its message and details masked, and loses its cause", () => {
    const error = new ToolError("upstream_error", `failed with ${SECRET}`, {
      cause: new Error(`cause ${SECRET}`),
      details: { header: `Cookie: ${SECRET}`, list: [SECRET] },
    })
    const masked = maskError(error, SECRETS) as ToolError
    expect(masked).toBeInstanceOf(ToolError)
    expect(masked).not.toBe(error)
    expect(masked.code).toBe("upstream_error")
    expect(masked.message).toBe(`failed with ${MASK}`)
    expect(masked.details).toEqual({ header: `Cookie: ${MASK}`, list: [MASK] })
    expect(masked.cause).toBeUndefined()
    expect(JSON.stringify([masked.message, masked.details, masked.stack])).not.toContain(SECRET)
  })

  test("a ToolError without details gets none", () => {
    const masked = maskError(new ToolError("not_found", "gone"), SECRETS) as ToolError
    expect(masked.code).toBe("not_found")
    expect(masked.details).toBeUndefined()
  })

  test("an abort passes through unchanged", () => {
    const abort = new DOMException(`stopped ${SECRET}`, "AbortError")
    const named = Object.assign(new Error("aborted"), { name: "AbortError" })
    expect(maskError(abort, SECRETS)).toBe(abort)
    expect(maskError(named, SECRETS)).toBe(named)
  })

  test("anything else is an internal_error with the masked text and no cause", () => {
    const plain = maskError(new Error(`boom ${SECRET}`, { cause: SECRET }), SECRETS) as ToolError
    expect(plain).toBeInstanceOf(ToolError)
    expect(plain.code).toBe("internal_error")
    expect(plain.message).toBe(`boom ${MASK}`)
    expect(plain.cause).toBeUndefined()

    expect((maskError(`text ${SECRET}`, SECRETS) as ToolError).message).toBe(`text ${MASK}`)
    expect((maskError(undefined, SECRETS) as ToolError).code).toBe("internal_error")
    const hostile = {
      toString: () => {
        throw new Error(SECRET)
      },
    }
    expect((maskError(hostile, SECRETS) as ToolError).message).not.toContain(SECRET)
  })
})
