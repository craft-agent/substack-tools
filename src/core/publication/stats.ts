import { isFiniteNumber, isRecord } from "../describe"
import { ToolError } from "../errors"
import type { SubstackCall } from "../substack/call"
import { failure } from "../substack/client-reply"
import { clipCodePoints, oneLine, UNTRUSTED_NOTE } from "../substack/clip"
import { namedPublication, ownPublication, publicationSummary, type OwnPublication } from "../substack/own-publication"
import { refuseForeignArguments } from "./arguments"
import type { PublicationReadInput, PublicationStats, StatsOutput } from "./schemas"

/** The most code points of the pledge currency a result keeps. */
const MAX_CURRENCY = 10

function unexpectedReply(own: OwnPublication): ToolError {
  return failure("upstream_error", "unexpected_reply", `The numbers of ${own.host} did not come back as an object.`)
}

/** `value` when it is a finite number, else null. */
function numberOrNull(value: unknown): number | null {
  return isFiniteNumber(value) ? value : null
}

/** `value` on one line, cut to `MAX_CURRENCY` code points, when it is text that holds some; else null. */
function currencyOrNull(value: unknown): string | null {
  const text = typeof value === "string" ? oneLine(value) : ""
  return text === "" ? null : clipCodePoints(text, MAX_CURRENCY).text
}

/** The numbers of Substack's summary under this package's names; one Substack does not give, or gives as another type, is null. */
function shapeStats(reply: Record<string, unknown>): PublicationStats {
  return {
    subscribers: numberOrNull(reply.subscribers),
    email_subscribers: numberOrNull(reply.totalEmail),
    email_subscribers_last_30_days: numberOrNull(reply.totalEmailLast30Days),
    app_subscribers: numberOrNull(reply.appSubscribers),
    app_subscribers_last_30_days: numberOrNull(reply.appSubscribersLast30Days),
    open_rate: numberOrNull(reply.openRate),
    open_rate_change: numberOrNull(reply.openRateDiff),
    pledges: numberOrNull(reply.numPledges),
    pledges_amount: numberOrNull(reply.pledgesAmount),
    pledge_currency: currencyOrNull(reply.pledgeCurrency),
    bestseller: typeof reply.isBestseller === "boolean" ? reply.isBestseller : null,
  }
}

/**
 * The numbers of the account's own publication. A bad argument fails before
 * any request. Finding the publication (the profile) and reading its summary
 * are one read of the account.
 */
export async function readStats(args: PublicationReadInput, call: SubstackCall): Promise<StatsOutput> {
  refuseForeignArguments(args)
  const named = namedPublication(args.publication)

  const { account, result } = await call({ account: args.account, kind: "read" }, async (client) => {
    const own = await ownPublication(client, named)
    const reply = await client.get(`${own.api}/publish-dashboard/summary`)
    return { own, reply }
  })
  const { own, reply } = result
  if (!isRecord(reply)) throw unexpectedReply(own)
  return {
    method: "stats",
    account,
    publication: publicationSummary(own),
    stats: shapeStats(reply),
    note: UNTRUSTED_NOTE,
  }
}
