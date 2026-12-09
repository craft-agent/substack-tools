import type { SubstackCall } from "../substack/call"
import type { UnsettledWrite } from "../substack/outbox-read"
import type { BoundSpec } from "../tool"

/** The bound of a release that says whether it may email subscribers. */
export const EMAIL_BOUND: BoundSpec = { kind: "allow", description: "Whether the release may email subscribers" }

/** The bound of a write that says how many earlier calls of its tool may have an unknown outcome. */
export const UNSETTLED_BOUND: BoundSpec = {
  kind: "max",
  description: "The most earlier calls of the tool on the same draft whose outcome is unknown",
}

/** The writes of `writes` by `tool`, on `draft` when one is given, in their order. */
export function unsettledBy(writes: readonly UnsettledWrite[], tool: string, draft?: number): UnsettledWrite[] {
  return writes.filter((write) => write.tool === tool && (draft === undefined || write.draft === draft))
}

/**
 * How many earlier calls of `tool` (on `draft`) have an unknown outcome: one call that contacts nothing, so it is not
 * counted against the account's caps.
 */
export async function countUnsettled(
  call: SubstackCall,
  account: string | undefined,
  tool: string,
  draft?: number,
): Promise<number> {
  const { result } = await call({ account, kind: "read" }, (_client, outbox) => outbox.unsettled())
  return unsettledBy(result, tool, draft).length
}
