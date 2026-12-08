import { parseDocument, type DocNode } from "../document/node"
import { ToolError } from "../errors"

/** What an empty body is read as. */
const EMPTY_DOCUMENT: DocNode = { type: "doc" }

/** The error of a body that is no document: nothing of it is echoed. */
function unreadableBody(): ToolError {
  return new ToolError("upstream_error", "The draft's body is not a document this tool can read.", {
    details: { reason: "unexpected_document" },
  })
}

/**
 * The document of a draft's `draft_body`: an empty one for a body that is absent, null or blank text, the parsed JSON
 * of other text, and an object as it is. Whether it is a document is for `parseDocument`.
 */
export function bodyOf(raw: unknown): DocNode {
  if (raw === undefined || raw === null) return EMPTY_DOCUMENT
  if (typeof raw !== "string") return parseDocument(raw)
  if (raw.trim() === "") return EMPTY_DOCUMENT
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw unreadableBody()
  }
  return parseDocument(value)
}
