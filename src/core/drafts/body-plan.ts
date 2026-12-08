import { markdownToDocument, type FromMarkdown, type Unconverted } from "../document/from-markdown"
import { ToolError } from "../errors"

/** The most unconverted constructs `details.unconverted` lists. */
const MAX_LISTED_UNCONVERTED = 20

/** What each kind of unconverted Markdown is, as the message of its refusal says it. */
const UNCONVERTED_TEXT: Readonly<Record<Unconverted["kind"], string>> = {
  html: "HTML that is neither a node marker nor one of the tags `<strong>`, `<em>`, `<s>`, `<code>`, `<sub>` and `<sup>`",
  image_in_text: "an image inside a line of text (an image stands alone in its paragraph)",
  image_source:
    "an image whose source is neither an `https://` address nor a path that is absolute or starts with `~/`",
  link_title: "a link with a title",
  footnote_without_reference: "a footnote that nothing refers to",
}

/** What a Markdown body becomes before anything is sent: the document, and what the call must still do for it. */
export type BodyPlan = Pick<FromMarkdown, "document" | "kept" | "localImages"> & {
  /** The distinct paths of the local images the Markdown names, as written, in order of first appearance. */
  paths: string[]
}

/** The refusal of Markdown that has no form in a Substack document; it lists where, and echoes none of the text. */
function unconvertedRefusal(unconverted: readonly Unconverted[]): ToolError {
  const kinds = [...new Set(unconverted.map(({ kind }) => kind))]
  const listed = unconverted.slice(0, MAX_LISTED_UNCONVERTED)
  const cut =
    unconverted.length > listed.length ? ` The first ${listed.length} of ${unconverted.length} are listed.` : ""
  return new ToolError(
    "invalid_argument",
    `The Markdown holds constructs that have no place in a Substack document: ${kinds.map((kind) => UNCONVERTED_TEXT[kind]).join("; ")}. ` +
      `Remove or rewrite them (\`details.unconverted\` gives each kind and line) and call again.${cut}`,
    { details: { reason: "unconverted", unconverted: listed.map(({ kind, line }) => ({ kind, line })) } },
  )
}

/** The blank-body refusal: `invalid_argument` for Markdown with nothing in it. */
function refuseBlankBody(markdown: string): void {
  if (markdown.trim() === "") throw new ToolError("invalid_argument", "The Markdown is blank; a draft needs a body.")
}

/** What a conversion made of Markdown, as a body: the refusal when it left constructs unconverted, else the plan. */
export function bodyPlanOf({ document, kept, localImages, unconverted }: FromMarkdown): BodyPlan {
  if (unconverted.length > 0) throw unconvertedRefusal(unconverted)
  return { document, kept, localImages, paths: [...new Set(localImages.map(({ path }) => path))] }
}

/**
 * The document a body of Markdown makes, with no document to be like: a new body takes the shapes measured in the
 * editor. `invalid_argument` for a blank body and for Markdown that has no form in the document
 * (`details.reason` `unconverted`); nothing is read from disk or sent.
 */
export function planBody(markdown: string): BodyPlan {
  refuseBlankBody(markdown)
  return bodyPlanOf(markdownToDocument(markdown))
}
