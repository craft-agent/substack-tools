import { isFiniteNumber, isRecord } from "../describe"
import { ToolError } from "../errors"
import type { SubstackCall } from "../substack/call"
import { failure } from "../substack/client-reply"
import { clipLine, UNTRUSTED_NOTE } from "../substack/clip"
import { namedPublication, ownPublication, publicationSummary } from "../substack/own-publication"
import { refuseForeignArguments, requireArgument } from "./arguments"
import type { Check, DraftReadInput, PrepublishOutput } from "./schemas"

/** What a draft's id is written as: digits, few enough to be a safe integer. */
const DRAFT_ID = /^[0-9]{1,15}$/

/** The most checks of each list a result keeps. */
const MAX_CHECKS = 50

/** The most code points of a check's identifier a result keeps. */
const MAX_IDENTIFIER = 100

/** The most code points of a text in a check's details a result keeps. */
const MAX_DETAIL_TEXT = 300

/** The most keys a check's details hold. */
const MAX_DETAILS = 10

/** The names a check's details may be given under. */
const DETAIL_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/

/** The check that names a check's kind; every other key of an entry is a detail. */
const IDENTIFIER_KEY = "identifier"

/** One list of checks as a result keeps it, and whether it was cut. */
type Checks = { checks: Check[]; cut: boolean }

/** The id `draft` names, as a number: `invalid_argument` (never echoing it) unless it is digits and above zero. */
function draftId(draft: string): number {
  const text = draft.trim()
  const id = DRAFT_ID.test(text) ? Number(text) : 0
  if (id < 1) throw new ToolError("invalid_argument", "`draft` must be a draft's id: digits, greater than zero.")
  return id
}

function unexpectedReply(): ToolError {
  return failure("upstream_error", "unexpected_reply", "The checks of the draft did not come back as an object.")
}

/** The details of a check: its other keys that read as a name and hold text, a finite number or a boolean. */
function detailsOf(entry: Record<string, unknown>): { details: Check["details"]; cut: boolean } {
  const details: Check["details"] = {}
  let cut = false
  for (const [key, value] of Object.entries(entry)) {
    if (key === IDENTIFIER_KEY || !DETAIL_KEY.test(key) || Object.keys(details).length >= MAX_DETAILS) continue
    if (typeof value === "string") {
      const text = clipLine(value, MAX_DETAIL_TEXT)
      cut ||= text.cut
      details[key] = text.text
    } else if (isFiniteNumber(value) || typeof value === "boolean") {
      details[key] = value
    }
  }
  return { details, cut }
}

/** The check an entry is, and whether a text in it was cut; null for an entry that is neither text nor an object. */
function shapeCheck(entry: unknown): { check: Check; cut: boolean } | null {
  if (typeof entry === "string") {
    const identifier = clipLine(entry, MAX_IDENTIFIER)
    return { check: { identifier: identifier.text || null, details: {} }, cut: identifier.cut }
  }
  if (!isRecord(entry)) return null
  const raw = entry[IDENTIFIER_KEY]
  const identifier = typeof raw === "string" ? clipLine(raw, MAX_IDENTIFIER) : { text: "", cut: false }
  const { details, cut } = detailsOf(entry)
  return { check: { identifier: identifier.text || null, details }, cut: identifier.cut || cut }
}

/** The checks of one list in the reply, at most `MAX_CHECKS`; a list that is absent or not a list gives none. */
function checksOf(value: unknown): Checks {
  const shaped = (Array.isArray(value) ? (value as unknown[]) : []).flatMap((entry) => shapeCheck(entry) ?? [])
  const kept = shaped.slice(0, MAX_CHECKS)
  return { checks: kept.map(({ check }) => check), cut: shaped.length > MAX_CHECKS || kept.some(({ cut }) => cut) }
}

/**
 * Substack's own checks of one draft of the account's publication. A bad
 * argument fails before any request. Finding the publication (the profile)
 * and reading the checks are one read of the account, which changes nothing.
 */
export async function readPrepublish(args: DraftReadInput, call: SubstackCall): Promise<PrepublishOutput> {
  refuseForeignArguments(args)
  const named = namedPublication(args.publication)
  const draft = draftId(requireArgument(args, "draft"))

  const { account, result } = await call({ account: args.account, kind: "read" }, async (client) => {
    const own = await ownPublication(client, named)
    const reply = await client.get(`${own.api}/drafts/${draft}/prepublish`)
    return { own, reply }
  })
  const { own, reply } = result
  if (!isRecord(reply)) throw unexpectedReply()
  const errors = checksOf(reply.errors)
  const suggestions = checksOf(reply.suggestions)
  return {
    method: "prepublish",
    account,
    publication: publicationSummary(own),
    draft,
    errors: errors.checks,
    suggestions: suggestions.checks,
    clipped: [...(errors.cut ? ["errors"] : []), ...(suggestions.cut ? ["suggestions"] : [])],
    note: UNTRUSTED_NOTE,
  }
}
