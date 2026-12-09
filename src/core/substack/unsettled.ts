import type { CallFact } from "../tool"
import type { SubstackCall } from "./call"
import type { UnsettledWrite } from "./outbox-read"

/** The label of the fact that names the earlier calls whose outcome is unknown. */
const EARLIER_CALL_LABEL = "Earlier call"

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

/**
 * The `Earlier call` fact: none for no unsettled write, else how many have an unknown outcome and when the latest was
 * sent.
 */
export function unsettledFacts(writes: readonly UnsettledWrite[]): CallFact[] {
  const [first, ...rest] = writes
  if (first === undefined) return []
  if (rest.length === 0) {
    return [{ label: EARLIER_CALL_LABEL, value: { text: "outcome unknown, sent {at}", values: { at: first.at } } }]
  }
  const latest = writes.reduce((a, b) => (Date.parse(b.at) > Date.parse(a.at) ? b : a)).at
  return [
    {
      label: EARLIER_CALL_LABEL,
      value: {
        text: "{count} with an unknown outcome, the latest sent {at}",
        values: { count: writes.length, at: latest },
      },
    },
  ]
}
