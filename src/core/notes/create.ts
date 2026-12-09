import { substackCall } from "../substack/call"
import { countUnsettled } from "../substack/unsettled"
import { ANY_TARGET } from "../targets"
import { defineTool, type BoundSpec } from "../tool"
import { describeNote } from "./facts"
import { gateNote, planNote } from "./plan"
import { resolveNote } from "./resolve"
import { postNoteWithConsent } from "./send"
import { MAX_NOTE_LENGTH, NOTE_CREATE_ID, noteCreateInput, noteCreateOutput, type NoteCreateOutput } from "./schemas"

/** The bound that says how long a Note a grant covers may be, in characters. */
const LENGTH_BOUND: BoundSpec = { kind: "max", description: "The longest Note, in characters" }

/** The bound that says how many earlier Notes may have an unknown outcome: a Note has no draft to count by. */
const UNSETTLED_BOUND: BoundSpec = {
  kind: "max",
  description: "The most earlier calls of the tool whose outcome is unknown",
}

/** Posts a Note, a short public text, on the account's Substack profile: plain text, as the call gives it. */
export const substackNoteCreate = defineTool({
  id: NOTE_CREATE_ID,
  title: "Post a Substack Note",
  intent: "About to post a Note on Substack",
  description:
    "Post a Note on the signed-in account's Substack profile: a short public text, not a post. It needs no publication, so an account that owns none can post one. " +
    `\`text\` is plain: each line that is not blank becomes one paragraph, a bare \`http://\` or \`https://\` address becomes a link, and Markdown is posted as written, not read. There is no image, attachment or reply. At most ${MAX_NOTE_LENGTH.toLocaleString("en-US")} characters, counted after the spaces around the text are dropped. ` +
    "A text that is blank or too long is refused with nothing sent, as `invalid_argument` with `details.reason` `empty` or `too_long` (`details.characters` and `details.max`). " +
    "The Note is public at once, and these tools cannot read it back, edit it or delete it: show the person the text first, and send only what they approved. " +
    "The person is shown the account, that the Note is public at once, its length, how many addresses it links, any earlier call of this tool whose outcome is unknown and the text as it will be sent before the call runs; it is asked every time, and one whose prompt went stale fails as `stale`, to be called again. " +
    "`uncertain` means the Note may have been posted: nothing here reads Notes, so the person looks at the account's profile on Substack, and you never post it again before they have looked. Nothing is retried. " +
    "Each call that sends the request is one write against the account's daily cap; one that is refused is none.",
  toolset: "notes",
  class: "administrative",
  targets: () => [ANY_TARGET],
  gate: gateNote,
  describe: async (args, ctx) => describeNote(await resolveNote(args, ctx, substackCall(ctx))),
  input: noteCreateInput,
  output: noteCreateOutput,
  bounds: { length: LENGTH_BOUND, unsettled: UNSETTLED_BOUND },
  measure: async (args, ctx) => ({
    length: planNote(args).characters,
    unsettled: await countUnsettled(substackCall(ctx), args.account, NOTE_CREATE_ID),
  }),
  async execute(args, ctx): Promise<NoteCreateOutput> {
    return postNoteWithConsent(substackNoteCreate, args, ctx, substackCall(ctx))
  },
})
