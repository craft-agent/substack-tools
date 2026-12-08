import { canonicalJson } from "../document/canonical"
import type { DocNode } from "../document/node"
import { ToolError } from "../errors"
import { keptTypes } from "./view"

/** What a new body does to the nodes the draft carries whole. */
export type KeptChange = {
  /** The nodes the old body carries whole that the new one lacks, with multiplicity. */
  dropped: DocNode[]
  /** The nodes the new body carries whole that the old one lacked, with multiplicity. */
  added: DocNode[]
}

/** The nodes of `from` that `against` does not have, comparing them as canonical JSON and counting each as often as it occurs. */
function surplus(from: readonly DocNode[], against: readonly DocNode[]): DocNode[] {
  const remaining = new Map<string, number>()
  for (const node of against) {
    const key = canonicalJson(node)
    remaining.set(key, (remaining.get(key) ?? 0) + 1)
  }
  return from.filter((node) => {
    const key = canonicalJson(node)
    const left = remaining.get(key) ?? 0
    if (left === 0) return true
    remaining.set(key, left - 1)
    return false
  })
}

/** What a body that carries `next` whole does to the nodes the old one carries, `current`; a node that only moved is no change. */
export function keptChange(current: readonly DocNode[], next: readonly DocNode[]): KeptChange {
  return { dropped: surplus(current, next), added: surplus(next, current) }
}

/** `count` nodes, as `1 node` or `3 nodes`. */
function nodes(count: number): string {
  return count === 1 ? "1 node" : `${count} nodes`
}

/**
 * The refusal of a new body that loses or alters nodes the draft carries whole, or adds ones it did not have: it
 * counts them and names their types, and says what to do instead. It echoes nothing of the nodes but their types.
 */
export function keptNodesRefusal({ dropped, added }: KeptChange): ToolError {
  const consequences = [
    ...(dropped.length > 0 ? [`lose or alter ${nodes(dropped.length)} the draft carries whole`] : []),
    ...(added.length > 0 ? [`add ${nodes(added.length)} it did not have`] : []),
  ]
  return new ToolError(
    "invalid_argument",
    `The new body would ${consequences.join(" and ")}. ` +
      "Start from the Markdown `substack_draft_read` `view` gives and keep every `substack-node` comment exactly as read, " +
      "or pass `replace_unsupported: true` to let them go.",
    {
      details: {
        reason: "kept_nodes_changed",
        dropped: dropped.length,
        added: added.length,
        dropped_types: keptTypes(dropped).types,
        added_types: keptTypes(added).types,
      },
    },
  )
}
