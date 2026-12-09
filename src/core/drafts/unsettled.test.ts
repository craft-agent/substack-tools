import { describe, expect, test } from "bun:test"
import { EMAIL_BOUND, UNSETTLED_BOUND } from "./unsettled"

describe("the bounds of a release", () => {
  test("`email` is a yes or no, and `unsettled` a ceiling on earlier calls whose outcome is unknown", () => {
    expect(EMAIL_BOUND).toEqual({ kind: "allow", description: "Whether the release may email subscribers" })
    expect(UNSETTLED_BOUND).toEqual({
      kind: "max",
      description: "The most earlier calls of the tool on the same draft whose outcome is unknown",
    })
  })
})
