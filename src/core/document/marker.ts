import { Buffer } from "node:buffer"
import { isRecord } from "../describe"
import { ToolError } from "../errors"
import { canonicalJson } from "./canonical"
import { isNodeShape, type DocNode } from "./node"

/** The name of the marker that carries a whole node. */
export const NODE_MARKER_NAME = "substack-node:v1"

/** The name of the marker that carries the attributes of the block before it. */
export const ATTRS_MARKER_NAME = "substack-attrs:v1"

/** A marker as written: its name, then its payload of base64url without padding, in a comment. */
const MARKER_PATTERN = /^<!--\s*(substack-node:v1|substack-attrs:v1)\s+([A-Za-z0-9_-]+)={0,2}\s*-->$/

/** Text that names a marker of any version, wherever it stands. */
const MARKER_NAME_PATTERN = /substack-(?:node|attrs):/

/** What a marker carries: a whole node, or the attributes of the block before it. */
export type Marker = { kind: "node"; node: DocNode } | { kind: "attrs"; attrs: Record<string, unknown> }

/** The `invalid_argument` of a marker that names itself and cannot be read. The text is never echoed. */
function unreadableMarker(): ToolError {
  return new ToolError(
    "invalid_argument",
    "A marker in the Markdown cannot be read. Markers must be kept exactly as they were read from the draft.",
    { details: { reason: "unreadable_marker" } },
  )
}

/** The comment that carries `value` under `name`. */
function write(name: string, value: unknown): string {
  return `<!-- ${name} ${Buffer.from(canonicalJson(value), "utf8").toString("base64url")} -->`
}

/** The comment that carries the whole `node`: `<!-- substack-node:v1 PAYLOAD -->`. */
export function nodeMarker(node: DocNode): string {
  return write(NODE_MARKER_NAME, node)
}

/** The comment that carries `attrs`, the attributes of the block before it: `<!-- substack-attrs:v1 PAYLOAD -->`. */
export function attrsMarker(attrs: Record<string, unknown>): string {
  return write(ATTRS_MARKER_NAME, attrs)
}

/** The JSON value in `payload`, or `undefined` when it is not exactly what `write` gives: re-encoding must return it. */
function decodePayload(payload: string): { value: unknown } | undefined {
  const bytes = Buffer.from(payload, "base64url")
  if (bytes.toString("base64url") !== payload) return undefined
  try {
    return { value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) }
  } catch {
    return undefined
  }
}

/**
 * The marker `html`, the content of one HTML token, is; `undefined` when it
 * names none. `invalid_argument` when it names one and cannot be read: a
 * payload that is not what this tool writes, a version it does not know, or
 * the name inside other text.
 */
export function readMarker(html: string): Marker | undefined {
  const text = html.trim()
  const found = MARKER_PATTERN.exec(text)
  if (found === null) {
    if (MARKER_NAME_PATTERN.test(text)) throw unreadableMarker()
    return undefined
  }
  const decoded = decodePayload(found[2]!)
  if (decoded === undefined) throw unreadableMarker()
  if (found[1] === NODE_MARKER_NAME) {
    if (!isNodeShape(decoded.value)) throw unreadableMarker()
    return { kind: "node", node: decoded.value }
  }
  if (!isRecord(decoded.value)) throw unreadableMarker()
  return { kind: "attrs", attrs: decoded.value }
}
