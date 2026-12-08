import { ToolError } from "../errors"

/** What a draft's id is written as: digits, few enough to be a safe integer. */
const DRAFT_ID = /^[0-9]{1,15}$/

/** The id `draft` names, as a number: `invalid_argument` (never echoing it) unless it is digits and above zero. */
export function draftId(draft: string): number {
  const text = draft.trim()
  const id = DRAFT_ID.test(text) ? Number(text) : 0
  if (id < 1) throw new ToolError("invalid_argument", "`draft` must be a draft's id: digits, greater than zero.")
  return id
}
