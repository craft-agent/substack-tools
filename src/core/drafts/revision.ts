import { createHash } from "node:crypto"
import { isRecord } from "../describe"
import { canonicalJson } from "../document/canonical"

/** The length of a revision, in lowercase hex characters. */
export const REVISION_LENGTH = 32

/** The text of `value` when it is text, else "": a subtitle that was cleared may come back as either. */
export function textOf(value: unknown): string {
  return typeof value === "string" ? value : ""
}

/**
 * A draft's body in one form whatever way Substack gave it: the canonical JSON of the document, whether it came as
 * a JSON string or as an object; text that is no JSON as it is; "" when there is none.
 */
export function canonicalBody(raw: unknown): string {
  if (raw === undefined || raw === null) return ""
  if (typeof raw !== "string") return canonicalJson(raw)
  try {
    return canonicalJson(JSON.parse(raw))
  } catch {
    return raw
  }
}

/** The `trigger_at` of each schedule of a draft that has one as text, sorted. */
export function scheduledTimes(schedules: unknown): string[] {
  if (!Array.isArray(schedules)) return []
  const times = (schedules as unknown[]).flatMap((schedule) =>
    isRecord(schedule) && typeof schedule.trigger_at === "string" ? [schedule.trigger_at] : [],
  )
  return times.sort()
}

/**
 * The state of a draft a change must name: a hash of what a person would see change, and nothing of when it was last
 * saved. The first `REVISION_LENGTH` hex characters of the SHA-256 of the canonical JSON of
 * `{ title, subtitle, body, audience, email, published, scheduled }`, taken from a draft as Substack gives one.
 */
export function draftRevision(reply: Record<string, unknown>): string {
  const state = {
    title: textOf(reply.draft_title),
    subtitle: textOf(reply.draft_subtitle),
    body: canonicalBody(reply.draft_body),
    audience: textOf(reply.audience),
    email: reply.should_send_email === true,
    published: reply.is_published === true,
    scheduled: scheduledTimes(reply.postSchedules),
  }
  return createHash("sha256").update(canonicalJson(state)).digest("hex").slice(0, REVISION_LENGTH)
}
