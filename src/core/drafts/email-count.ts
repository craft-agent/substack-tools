import { isRecord } from "../describe"
import { isToolError, type ErrorCode } from "../errors"
import type { SubstackClient } from "../substack/client"
import type { OwnPublication } from "../substack/own-publication"

/** The failures of the summary that say something about the whole call, never about the number alone. */
const KEPT_CODES: readonly ErrorCode[] = ["unauthenticated", "rate_limited"]

/**
 * How many email subscribers the publication has, as the dashboard's summary says: one read. `null` when the summary
 * cannot give the number (a reply that is not one, or any failure of the request but a refused session or a rate
 * limit, which are the call's own). A cancellation is never swallowed.
 */
export async function emailSubscribers(client: SubstackClient, own: OwnPublication): Promise<number | null> {
  try {
    const reply = await client.get(`${own.api}/publish-dashboard/summary`)
    const total = isRecord(reply) ? reply.totalEmail : undefined
    return typeof total === "number" && Number.isSafeInteger(total) && total >= 0 ? total : null
  } catch (error) {
    if (!isToolError(error) || KEPT_CODES.includes(error.code)) throw error
    return null
  }
}
