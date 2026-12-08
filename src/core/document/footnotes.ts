import type { Token } from "markdown-it"
import { ToolError } from "../errors"
import type { Maker } from "./make"
import type { DocNode } from "./node"
import type { BlockNode } from "./token-tree"

/** The most references a document may carry, the ones inside footnotes counted; a footnote that cites another is copied once per citation. */
export const MAX_FOOTNOTE_ANCHORS = 1000

/** One footnote of the Markdown: its blocks, and the line it stands on when it is a definition. */
export type FootnoteDefinition = { blocks: BlockNode[]; line: number | null }

/** Renders the blocks of one definition. `again` is true when an earlier rendering of it has reported what it could not convert. */
export type RenderDefinition = (blocks: BlockNode[], line: number | null, again: boolean) => DocNode[]

/** A reference whose footnote is yet to be written. */
type Pending = { number: number; id: number; ancestors: ReadonlySet<number>; line: number | null }

/** Numbers the references of a document and writes their footnotes. */
export type Footnotes = {
  /** The anchor for `token`, a `footnote_ref`, found on `line`; `undefined` when it cites the footnote it stands in. */
  anchor(token: Token, line: number | null): DocNode | undefined
  /** The footnote of every anchor made, in number order, those inside a footnote's own blocks included. */
  appendix(render: RenderDefinition): DocNode[]
  /** The ids of the footnotes some anchor cites. */
  cited(): ReadonlySet<number>
}

/** The error of a document with more references than `MAX_FOOTNOTE_ANCHORS`. The Markdown is never echoed. */
function tooManyReferences(): ToolError {
  return new ToolError("invalid_argument", "The Markdown has too many footnote references. Cite fewer footnotes.", {
    details: { reason: "too_many_footnotes", limit: MAX_FOOTNOTE_ANCHORS },
  })
}

/** The footnotes of a document, by the id `markdown-it-footnote` gave them. */
export function createFootnotes(definitions: ReadonlyMap<number, FootnoteDefinition>, maker: Maker): Footnotes {
  const pending: Pending[] = []
  const cited = new Set<number>()
  let inside: ReadonlySet<number> = new Set()
  return {
    anchor(token, line) {
      const id = Number(token.meta?.id)
      if (!definitions.has(id) || inside.has(id)) return undefined
      if (pending.length >= MAX_FOOTNOTE_ANCHORS) throw tooManyReferences()
      const number = pending.length + 1
      pending.push({ number, id, ancestors: new Set([...inside, id]), line })
      return maker.node("footnoteAnchor", { number })
    },
    appendix(render) {
      const rendered = new Set<number>()
      const footnotes: DocNode[] = []
      // The list grows while it is read: a footnote may cite others, which are numbered after all the ones before.
      for (const entry of pending) {
        const definition = definitions.get(entry.id)!
        inside = entry.ancestors
        const blocks = render(definition.blocks, entry.line ?? definition.line, rendered.has(entry.id))
        rendered.add(entry.id)
        cited.add(entry.id)
        footnotes.push(maker.node("footnote", { number: entry.number }, blocks))
      }
      inside = new Set()
      return footnotes
    },
    cited: () => cited,
  }
}
