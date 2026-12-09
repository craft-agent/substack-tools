import type { DocNode } from "../document/node"
import { ToolError } from "../errors"
import { noteDocument } from "./document"
import { MAX_NOTE_LENGTH, type NoteCreateInput } from "./schemas"

/** What a call to post a Note is, worked out from its arguments alone: no request. */
export type NotePlan = {
  /** The text with the spaces at both ends dropped: what the Note says. */
  text: string
  /** How many code points the text holds. */
  characters: number
  /** The document the Note is posted as. */
  document: DocNode
}

/**
 * The plan of a call: the text trimmed, its length in code points and the document it makes. `invalid_argument` for a
 * text with nothing but white space (`details.reason` `empty`) and one over the limit (`too_long`, with
 * `details.characters` and `details.max`); neither error holds the text. The same arguments give the same plan.
 */
export function planNote(args: NoteCreateInput): NotePlan {
  const text = args.text.trim()
  if (text === "") {
    throw new ToolError("invalid_argument", "The Note is empty. Give it a text to post.", {
      details: { reason: "empty" },
    })
  }
  const characters = Array.from(text).length
  if (characters > MAX_NOTE_LENGTH) {
    throw new ToolError(
      "invalid_argument",
      `The Note is ${characters} characters long and a Note holds at most ${MAX_NOTE_LENGTH}. Shorten it and call again.`,
      { details: { reason: "too_long", characters, max: MAX_NOTE_LENGTH } },
    )
  }
  return { text, characters, document: noteDocument(text) }
}

/** Refuses a call no answer may let run, before anyone is asked: what `planNote` refuses. It reads and contacts nothing. */
export function gateNote(args: NoteCreateInput): void {
  planNote(args)
}
