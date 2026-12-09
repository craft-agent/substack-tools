import { z } from "zod"
import { accountArgument, accountResult } from "../substack/page"

/** The id of the tool that posts a Note; the ledger of a write names its tool by it. */
export const NOTE_CREATE_ID = "substack_note_create"

/** The most characters a Note holds, counted as code points of its text once the spaces at both ends are dropped. */
export const MAX_NOTE_LENGTH = 5000

export const noteCreateInput = z.strictObject({
  account: accountArgument(),
  text: z
    .string()
    // A code point takes at most two UTF-16 units, so this only keeps a huge text from being read; the plan counts points.
    .max(MAX_NOTE_LENGTH * 2)
    .describe(
      `The Note's text, plain: each line that is not blank becomes one paragraph and a bare \`http://\` or \`https://\` address becomes a link. Markdown is posted as written. Not blank, at most ${MAX_NOTE_LENGTH.toLocaleString("en-US")} characters once the spaces around it are dropped.`,
    ),
})

export const noteCreateOutput = z.object({
  account: accountResult.describe("The label of the account that wrote."),
  posted: z
    .object({
      id: z.number().int().describe("Substack's id of the Note."),
      url: z
        .string()
        .nullable()
        .describe("The Note's public address, when the account's profile gives a handle it can be made from."),
    })
    .describe("The Note that was posted."),
  note: z.string().describe("What the call did: the Note is public, and these tools cannot read, change or delete it."),
})

export type NoteCreateInput = z.infer<typeof noteCreateInput>
export type NoteCreateOutput = z.infer<typeof noteCreateOutput>
