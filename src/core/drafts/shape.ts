import { isRecord } from "../describe"
import { isoDate, MAX_LABEL, MAX_TITLE } from "../posts/shape"
import { clipLine } from "../substack/clip"
import type { OwnPublication } from "../substack/own-publication"
import type { Draft } from "./schemas"

/** The order `clipped` lists the fields in. */
const CLIPPED_ORDER = ["title", "subtitle", "audience", "type"]

/** The first of `values` that is text with something in it, else undefined. */
function firstFilled(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === "string" && clipLine(value, 1).text !== "")
}

/** When Substack will release the draft: the `trigger_at` of the first schedule that holds a date, else null. */
function scheduledFor(schedules: unknown): string | null {
  if (!Array.isArray(schedules)) return null
  for (const schedule of schedules as unknown[]) {
    const date = isRecord(schedule) ? isoDate(schedule.trigger_at) : null
    if (date !== null) return date
  }
  return null
}

/** A draft as Substack lists it (`raw` holds its `id`), with every text on one line and cut; whatever Substack leaves out, or gives as another type, is null. */
export function shapeDraft(raw: Record<string, unknown>, own: OwnPublication): Draft {
  const clipped: string[] = []
  const clip = (name: string, value: string | undefined, max: number): string | null => {
    if (value === undefined) return null
    const result = clipLine(value, max)
    if (result.cut) clipped.push(name)
    return result.text
  }
  const id = raw.id as number
  return {
    id,
    title: clip("title", firstFilled(raw.draft_title, raw.title), MAX_TITLE),
    subtitle: clip("subtitle", firstFilled(raw.draft_subtitle, raw.subtitle), MAX_TITLE),
    audience: clip("audience", firstFilled(raw.audience), MAX_LABEL),
    type: clip("type", firstFilled(raw.type), MAX_LABEL),
    created: isoDate(raw.draft_created_at),
    updated: isoDate(raw.draft_updated_at),
    scheduled_for: scheduledFor(raw.postSchedules),
    emails_on_release: typeof raw.should_send_email === "boolean" ? raw.should_send_email : null,
    edit_url: `${new URL(own.api).origin}/publish/post/${id}`,
    clipped: CLIPPED_ORDER.filter((name) => clipped.includes(name)),
  }
}
