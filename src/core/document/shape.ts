import { canonicalJson, compareCodeUnits } from "./canonical"
import { walkNodes, type DocMark, type DocNode } from "./node"

/** The node types that have a Markdown form, with the attribute names their Markdown says. */
export const SAID_BY_NODE: Readonly<Record<string, readonly string[]>> = {
  paragraph: [],
  heading: ["level"],
  bullet_list: [],
  ordered_list: ["start", "order"],
  list_item: [],
  blockquote: [],
  horizontal_rule: [],
  code_block: ["language"],
  hard_break: [],
  captionedImage: [],
  image2: ["src", "alt", "href"],
  caption: [],
  footnoteAnchor: ["number"],
  footnote: ["number"],
  latex_block: ["persistentExpression"],
  pullquote: [],
  calloutBlock: [],
  text: [],
}

/** The mark types that have a Markdown form, with the attribute names their Markdown says. */
export const SAID_BY_MARK: Readonly<Record<string, readonly string[]>> = {
  link: ["href"],
  em: [],
  strong: [],
  code: [],
  strikethrough: [],
  subscript: [],
  superscript: [],
}

/** Attribute names that belong to one node and are never shared; "*" means every attribute of the type. */
export const OWN_BY_NODE: Readonly<Record<string, readonly string[] | "*">> = {
  image2: "*",
  latex_block: ["id"],
}

/** The order Substack's editor keeps a text's marks in. */
export const MARK_ORDER: readonly string[] = [
  "link",
  "em",
  "strong",
  "code",
  "strikethrough",
  "subscript",
  "superscript",
]

/** What a type's nodes share: the attributes besides the said ones, or `null` when its nodes carry no `attrs` at all. */
export type Rest = Readonly<Record<string, unknown>> | null

/** What the nodes and the marks of a document share, type by type. */
export type Shape = { nodes: Readonly<Record<string, Rest>>; marks: Readonly<Record<string, Rest>> }

/** What Substack's editor gives each type, as measured; used for a type the document has no node of. */
export const EDITOR_SHAPE: Shape = {
  nodes: {
    paragraph: { textAlign: null },
    heading: { textAlign: null },
    bullet_list: null,
    ordered_list: { type: null },
    list_item: null,
    blockquote: null,
    horizontal_rule: null,
    code_block: {},
    hard_break: null,
    captionedImage: null,
    image2: {
      srcNoWatermark: null,
      fullscreen: null,
      imageSize: null,
      height: null,
      width: null,
      resizeWidth: null,
      bytes: null,
      title: null,
      type: null,
      belowTheFold: false,
      topImage: false,
      internalRedirect: null,
      isProcessing: false,
      align: null,
      offset: false,
    },
    caption: null,
    footnoteAnchor: {},
    footnote: {},
    latex_block: {},
    pullquote: { align: null, color: null },
    calloutBlock: null,
    text: null,
  },
  marks: {
    link: { target: "_blank", rel: "noopener noreferrer nofollow", class: null },
    em: null,
    strong: null,
    code: null,
    strikethrough: null,
    subscript: null,
    superscript: null,
  },
}

/** The attributes of `node` its Markdown does not say; `null` when it has no `attrs`. (Same for a mark.) */
export function restOf(kind: "node" | "mark", item: DocNode | DocMark): Rest {
  if (item.attrs === undefined) return null
  const table = kind === "node" ? SAID_BY_NODE : SAID_BY_MARK
  const said = Object.hasOwn(table, item.type) ? table[item.type]! : []
  return Object.fromEntries(Object.entries(item.attrs).filter(([name]) => !said.includes(name)))
}

/** Whether more than half of `total` is `count`. */
function isMajority(count: number, total: number): boolean {
  return count * 2 > total
}

/** The attribute names of `type` that belong to one node, so are never shared. */
function ownNames(type: string): readonly string[] | "*" {
  return Object.hasOwn(OWN_BY_NODE, type) ? OWN_BY_NODE[type]! : []
}

/** What the `rests` of one type's items share, or `null` when most carry no `attrs`. */
function sharedRest(rests: readonly Rest[], own: readonly string[]): Rest {
  if (isMajority(rests.filter((rest) => rest === null).length, rests.length)) return null
  const tallies = new Map<string, Map<string, { value: unknown; count: number }>>()
  for (const rest of rests) {
    if (rest === null) continue
    for (const [name, value] of Object.entries(rest)) {
      if (own.includes(name)) continue
      const byValue = tallies.get(name) ?? new Map<string, { value: unknown; count: number }>()
      const key = canonicalJson(value)
      const tally = byValue.get(key) ?? { value, count: 0 }
      tally.count += 1
      byValue.set(key, tally)
      tallies.set(name, byValue)
    }
  }
  const shared: Array<[string, unknown]> = []
  for (const [name, byValue] of [...tallies].sort(([a], [b]) => compareCodeUnits(a, b))) {
    for (const { value, count } of byValue.values()) {
      if (isMajority(count, rests.length)) shared.push([name, value])
    }
  }
  return Object.fromEntries(shared)
}

/**
 * What the nodes and marks of `document` share, type by type; `EDITOR_SHAPE`'s
 * entry for a type it has none of, and for a type `OWN_BY_NODE` gives wholly
 * to each node.
 */
export function sharedAttributes(document: DocNode): Shape {
  const nodes: DocNode[] = [...walkNodes(document)]
  const marks: DocMark[] = nodes.flatMap((node) => node.marks ?? [])
  const shareOf = (
    kind: "node" | "mark",
    said: Readonly<Record<string, readonly string[]>>,
    items: readonly (DocNode | DocMark)[],
    editor: Readonly<Record<string, Rest>>,
  ): Record<string, Rest> =>
    Object.fromEntries(
      Object.keys(said).map((type): [string, Rest] => {
        const ofType = items.filter((item) => item.type === type)
        const own = kind === "node" ? ownNames(type) : []
        // A type whose every attribute belongs to one node learns nothing from the others: a new one gets the editor's.
        if (ofType.length === 0 || own === "*") return [type, editor[type] ?? null]
        return [
          type,
          sharedRest(
            ofType.map((item) => restOf(kind, item)),
            own,
          ),
        ]
      }),
    )
  return {
    nodes: shareOf("node", SAID_BY_NODE, nodes, EDITOR_SHAPE.nodes),
    marks: shareOf("mark", SAID_BY_MARK, marks, EDITOR_SHAPE.marks),
  }
}
