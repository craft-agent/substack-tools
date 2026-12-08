import createMarkdownIt, { type MarkdownIt, type StateCore, type Token } from "markdown-it"
import container from "markdown-it-container"
import footnote from "markdown-it-footnote"
import subscript from "markdown-it-sub"
import superscript from "markdown-it-sup"
import { markerLinePlugin } from "./marker-line"
import { mathBlockPlugin } from "./math"

/** The name of the entry in the parse environment that holds `FootnotePositions`. */
const POSITIONS_KEY = "footnotePositions"

/** The containers the parser reads, each making the tokens `container_<name>_open` and `_close`, and the node it becomes. */
export const CONTAINER_NODES = { pullquote: "pullquote", callout: "calloutBlock" } as const

/** What `markdown-it-footnote` leaves out of its tokens: where a definition stood, and what came right after it. */
export type FootnotePositions = {
  /** The 1-based line each definition's content starts on, by label. */
  lines: Map<string, number>
  /** The tokens that come right after a definition in the stream the plugin removes it from. */
  followers: Set<Token>
}

/** What `markdown-it-footnote` keeps in the parse environment. */
type FootnoteEnv = { refs?: Record<string, number> }

/** A parsed text: its block tokens, and what the footnote plugin left out of them. */
export type ParsedMarkdown = {
  tokens: Token[]
  positions: FootnotePositions
  /** The footnote id each defined label was referenced as, or -1 when it never was, by label. */
  labels: Map<string, number>
}

/** The core rule that notes, before the footnote plugin removes the definitions, where each stood. */
function recordFootnotePositions(state: StateCore): void {
  const positions: FootnotePositions = { lines: new Map(), followers: new Set() }
  state.env[POSITIONS_KEY] = positions
  const open: string[] = []
  let afterDefinition = false
  for (const token of state.tokens) {
    if (token.type === "footnote_reference_open") {
      open.push(String(token.meta?.label ?? ""))
    } else if (token.type === "footnote_reference_close") {
      open.pop()
      afterDefinition = open.length === 0
    } else if (open.length > 0) {
      const label = open[open.length - 1]!
      if (token.map !== null && !positions.lines.has(label)) positions.lines.set(label, token.map[0] + 1)
    } else if (afterDefinition) {
      positions.followers.add(token)
      afterDefinition = false
    }
  }
}

/** The one parser: CommonMark with strikethrough, footnotes, `~sub~`, `^sup^`, math blocks, the two containers, node markers inside a line and destinations as written. */
function createParser(): MarkdownIt {
  const parser = createMarkdownIt("commonmark").enable("strikethrough")
  parser.use(footnote).use(subscript).use(superscript).use(mathBlockPlugin).use(markerLinePlugin)
  // A destination is what the Markdown says, not its percent-encoded form: a link to a Japanese address or a path with a space reads back as written.
  parser.normalizeLink = (url) => url
  for (const name of Object.keys(CONTAINER_NODES)) parser.use(container, name)
  parser.core.ruler.before("footnote_tail", "footnote_positions", recordFootnotePositions)
  return parser
}

/** The parser, built once per module load. */
const parser = createParser()

/** `markdown` as block tokens, with the footnote plugin's own leavings. */
export function parseMarkdown(markdown: string): ParsedMarkdown {
  const env: Record<string, unknown> = {}
  const tokens = parser.parse(markdown, env)
  const refs = (env.footnotes as FootnoteEnv | undefined)?.refs ?? {}
  return {
    tokens,
    positions: (env[POSITIONS_KEY] as FootnotePositions | undefined) ?? { lines: new Map(), followers: new Set() },
    labels: new Map(Object.entries(refs).map(([key, id]) => [key.slice(1), id])),
  }
}

/** `text` with every percent-escape decoded, and an invalid one left as written. */
export function decodePercent(text: string): string {
  return parser.utils.lib.mdurl.decode(text, "")
}
