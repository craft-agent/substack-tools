import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { argumentRules } from "./arguments"

type Input = { method: "one" | "two"; account?: string; a?: string; b?: number }

const rules = argumentRules<Input>({
  names: ["method", "account", "a", "b"],
  shared: ["method", "account"],
  methods: { one: ["a"], two: ["b"] },
})

function refusal(run: () => unknown): ToolError {
  try {
    run()
  } catch (error) {
    if (error instanceof ToolError) return error
    throw error
  }
  throw new Error("expected a ToolError")
}

describe("argumentRules", () => {
  test("accepts the shared arguments and the method's own", () => {
    expect(() => rules.refuseForeignArguments({ method: "one", account: "x", a: "v" })).not.toThrow()
    expect(() => rules.refuseForeignArguments({ method: "two", b: 3 })).not.toThrow()
  })

  test("refuses another method's argument, naming it and never its value", () => {
    const error = refusal(() => rules.refuseForeignArguments({ method: "one", b: 987654 }))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).toBe("`b` is not an argument of `one`.")
  })

  test("an argument present but undefined counts as absent", () => {
    expect(() => rules.refuseForeignArguments({ method: "one", b: undefined })).not.toThrow()
    expect(refusal(() => rules.requireArgument({ method: "one", a: undefined }, "a")).message).toBe(
      "`a` is required by `one`.",
    )
  })

  test("requires an argument and returns its value", () => {
    expect(rules.requireArgument({ method: "one", a: "v" }, "a")).toBe("v")
    expect(refusal(() => rules.requireArgument({ method: "one" }, "a")).code).toBe("invalid_argument")
  })
})
