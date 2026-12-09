import { z } from "zod"
import { publicationSchema } from "../publication/schemas"
import { accountArgument, accountResult } from "../substack/page"
import { REVISION_LENGTH } from "./revision"
import { draftSchema, MAX_DRAFT_LENGTH } from "./schemas"
import { MAX_REVISION_LENGTH } from "./update-schemas"
import { publicationArgument } from "./write-schemas"

/** The id of the tool that cancels a draft's release; the ledger of a write names its tool by it. */
export const DRAFT_UNSCHEDULE_ID = "substack_draft_unschedule"

export const draftUnscheduleInput = z.strictObject({
  account: accountArgument(),
  publication: publicationArgument(),
  draft: z
    .string()
    .max(MAX_DRAFT_LENGTH)
    .describe("The id of the draft whose release is cancelled, as digits, as `substack_draft_read` `view` takes it."),
  revision: z
    .string()
    .max(MAX_REVISION_LENGTH)
    .describe(
      `The \`revision\` \`substack_draft_read\` \`view\` gave for this draft: ${REVISION_LENGTH} lowercase hex characters. A draft that has changed since is refused as \`stale\`.`,
    ),
})

export const draftUnscheduleOutput = z.object({
  account: accountResult.describe("The label of the account that wrote."),
  publication: publicationSchema.describe("The publication the draft is in."),
  draft: draftSchema
    .nullable()
    .describe("The draft as Substack gave it when it was read after the cancellation; null when it could not be read."),
  cancelled: z
    .array(z.string())
    .describe("The release times Substack held for the draft before the call, as it gave them."),
  shown: z
    .enum(["cancelled", "still_scheduled", "published", "unread"])
    .describe(
      "What the draft showed afterwards: `published` (it is published, whatever release times it lists), else `cancelled` (no release is left), `still_scheduled` (it is not published and still shows a release) or `unread` (it could not be read).",
    ),
  note: z.string().describe("What the call did and what the draft shows now."),
})

export type DraftUnscheduleInput = z.infer<typeof draftUnscheduleInput>
export type DraftUnscheduleOutput = z.infer<typeof draftUnscheduleOutput>
