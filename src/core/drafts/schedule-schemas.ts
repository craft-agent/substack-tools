import { z } from "zod"
import { publicationSchema } from "../publication/schemas"
import { accountArgument, accountResult } from "../substack/page"
import { MAX_AHEAD_DAYS, MIN_AHEAD_MINUTES } from "./release-time"
import { REVISION_LENGTH } from "./revision"
import { draftSchema, MAX_DRAFT_LENGTH } from "./schemas"
import { MAX_REVISION_LENGTH } from "./update-schemas"
import { publicationArgument } from "./write-schemas"

/** The id of the tool that schedules a draft's release; the ledger of a write names its tool by it. */
export const DRAFT_SCHEDULE_ID = "substack_draft_schedule"

/** The most characters `at` may hold: a time with seconds, a fraction and an offset is under 40. */
const MAX_AT_LENGTH = 40

export const draftScheduleInput = z.strictObject({
  account: accountArgument(),
  publication: publicationArgument(),
  draft: z
    .string()
    .max(MAX_DRAFT_LENGTH)
    .describe("The id of the draft to schedule, as digits, as `substack_draft_read` `view` takes it."),
  revision: z
    .string()
    .max(MAX_REVISION_LENGTH)
    .describe(
      `The \`revision\` \`substack_draft_read\` \`view\` gave for this draft: ${REVISION_LENGTH} lowercase hex characters. A draft that has changed since is refused as \`stale\`.`,
    ),
  at: z
    .string()
    .max(MAX_AT_LENGTH)
    .describe(
      `When the draft is released: a time with the person's own UTC offset, such as \`2030-01-15T09:30:00+01:00\` or \`2030-01-15T08:30:00Z\`; one without an offset is refused. At least ${MIN_AHEAD_MINUTES} minutes and at most ${MAX_AHEAD_DAYS} days from now.`,
    ),
  send_email: z
    .boolean()
    .describe(
      "Whether Substack emails the post to the publication's subscribers when it is released, as well as putting it on the web. An email cannot be recalled, so it must be given, and it is the person's to decide.",
    ),
})

export const draftScheduleOutput = z.object({
  account: accountResult.describe("The label of the account that wrote."),
  publication: publicationSchema.describe("The publication the draft is in."),
  draft: draftSchema
    .nullable()
    .describe("The draft as Substack gave it when it was read after the schedule; null when it could not be read."),
  at: z.string().describe("The release time asked for, as ISO 8601 in UTC."),
  email_requested: z.boolean().describe("Whether the call asked Substack to email the post when it is released."),
  shown: z
    .enum(["as_asked", "differs", "published", "unread"])
    .describe(
      "What the draft showed afterwards: `published` (it is published), else `as_asked` (exactly one release, at the time asked, and the email setting as asked), `differs` (anything else) or `unread` (it could not be read).",
    ),
  note: z.string().describe("What the call did and what the draft shows now."),
})

export type DraftScheduleInput = z.infer<typeof draftScheduleInput>
export type DraftScheduleOutput = z.infer<typeof draftScheduleOutput>
