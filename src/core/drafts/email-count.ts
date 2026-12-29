import { isRecord } from "../describe"
import { isToolError, type ToolError } from "../errors"
import type { SubstackClient } from "../substack/client"
import { REAUTHENTICATION_REASON } from "../substack/client-reply"
import type { OwnPublication } from "../substack/own-publication"

/**
 * Whether a failure of the summary says something about the whole call, not about the number alone. A request to
 * confirm the person is about the summary alone: the release itself never asks for it.
 */
function isCallsOwn(error: ToolError): boolean {
  if (error.code === "rate_limited") return true
  return error.code === "unauthenticated" && error.details?.reason !== REAUTHENTICATION_REASON
}

/**
 * How many email subscribers the publication has, as the dashboard's summary says: one read. `null` when the summary
 * cannot give the number (a reply that is not one, or any failure of the request but a refused session or a rate
 * limit, which are the call's own; being asked to confirm the person for this request is no refused session). A
 * cancellation is never swallowed.
 */
export async function emailSubscribers(client: SubstackClient, own: OwnPublication): Promise<number | null> {
  try {
    const reply = await client.get(`${own.api}/publish-dashboard/summary`)
    const total = isRecord(reply) ? reply.totalEmail : undefined
    return typeof total === "number" && Number.isSafeInteger(total) && total >= 0 ? total : null
  } catch (error) {
    if (!isToolError(error) || isCallsOwn(error)) throw error
    return null
  }
}
