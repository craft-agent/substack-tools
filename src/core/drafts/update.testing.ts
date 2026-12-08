import { doc, p, text } from "../document/builders.testing"
import { documentToMarkdown } from "../document/to-markdown"
import { ToolError } from "../errors"
import type { FakeWrite } from "../substack/call.testing"
import { listOutbox } from "../substack/outbox.testing"
import { BUTTON, createFixture, type CreateFixture } from "./create.testing"
import { draftItem } from "./drafts.testing"
import { draftRevision } from "./revision"
import { draftUpdateInput, type DraftUpdateInput } from "./update-schemas"

/** Fixtures the draft-update tests share, beside the create's: a draft that exists, and what changes it. */

/** The id of the draft the tests change. */
export const DRAFT_ID = 7

/** What the draft's body is: two paragraphs and a button carried whole, in a marker. */
export const OLD_DOCUMENT = doc(p(text("Old first paragraph.")), BUTTON, p(text("Old last paragraph.")))

/** The Markdown `view` gives for `OLD_DOCUMENT`, marker and all. */
export const OLD_MARKDOWN = documentToMarkdown(OLD_DOCUMENT).markdown

/** The title the draft has before a change. */
export const OLD_TITLE = "Old title 9137"

/** The draft as Substack gives it before a change: not scheduled, not published, with the body above; `parts` replace or add keys. */
export function existingDraft(parts: Record<string, unknown> = {}): Record<string, unknown> {
  return draftItem(DRAFT_ID, {
    draft_title: OLD_TITLE,
    draft_subtitle: "Old subtitle",
    draft_body: JSON.stringify(OLD_DOCUMENT),
    ...parts,
  })
}

/** A draft scheduled for `when`, as Substack gives one. */
export function scheduledDraft(when = "2026-12-20T08:00:00.000Z", parts: Record<string, unknown> = {}) {
  return existingDraft({ postSchedules: [{ trigger_at: when }], ...parts })
}

/** The revision of the draft as it exists before a change. */
export const OLD_REVISION = draftRevision(existingDraft())

/** The tool's arguments as a harness would send them, checked by the input schema; the title is changed unless `parts` say otherwise. */
export function updateArgs(parts: Record<string, unknown> = {}): DraftUpdateInput {
  return draftUpdateInput.parse({ draft: String(DRAFT_ID), revision: OLD_REVISION, title: "New title 4821", ...parts })
}

/** The error `run` throws; fails the test when it does not throw a `ToolError`. */
export function refusal(run: () => unknown): ToolError {
  try {
    run()
  } catch (error) {
    if (error instanceof ToolError) return error
    throw error
  }
  throw new Error("expected a ToolError")
}

/** The draft as Substack gives it after the request `request`: the fields it sent replace the old ones. */
export function changedBy(request: FakeWrite): Record<string, unknown> {
  return existingDraft(request.json as Record<string, unknown>)
}

/** What the fake answers besides the defaults. */
export type UpdateAnswers = {
  /** The draft, asked at every read of it; `existingDraft()` by default. */
  draft?: () => unknown
  /** The reply to the request that changes it; the draft with what was sent by default. */
  put?: (request: FakeWrite) => unknown
  /** The reply to the `n`th image upload; an address by default. */
  image?: (request: FakeWrite, n: number) => unknown
  /** The profile; an admin of `ann` whose user id is 7 by default. */
  profile?: unknown
}

/** What the label's outbox holds: nothing when no write ever opened a ledger there. */
export async function outboxEntries({ outbox }: Pick<CreateFixture, "outbox">): Promise<string[]> {
  return listOutbox(outbox.paths).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return []
    throw error
  })
}

/** A create fixture whose fake call holds the draft, the way it changes and the image uploads. */
export type UpdateFixture = CreateFixture & {
  /** The requests that change a draft, in order. */
  puts(): FakeWrite[]
}

/** A temporary place to change a draft from: the create's fixture, answering as `answers` say. */
export async function updateFixture(answers: UpdateAnswers = {}): Promise<UpdateFixture> {
  const fixture = await createFixture({
    listing: answers.draft ?? (() => existingDraft()),
    draft: answers.put ?? changedBy,
    ...(answers.image !== undefined && { image: answers.image }),
    ...(answers.profile !== undefined && { profile: answers.profile }),
  })
  return { ...fixture, puts: fixture.drafts }
}
