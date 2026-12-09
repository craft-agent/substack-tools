import type { BoundSpec } from "../tool"

/** The bound of a release that says whether it may email subscribers. */
export const EMAIL_BOUND: BoundSpec = { kind: "allow", description: "Whether the release may email subscribers" }

/** The bound of a write that says how many earlier calls of its tool may have an unknown outcome. */
export const UNSETTLED_BOUND: BoundSpec = {
  kind: "max",
  description: "The most earlier calls of the tool on the same draft whose outcome is unknown",
}
