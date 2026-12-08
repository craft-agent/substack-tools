import { endsWithSpace, lineStartEscapeIndex, spaceEntity, startsWithSpace } from "./escape"
import { HARD_BREAK, type Atom } from "./inline-atoms"

/** A written line that ends in a run of `#`, which a heading reads as its closing sequence when a space or the line's start comes before it. */
const CLOSING_HASHES = /(^|[ \t])(#+)$/

/** `str` with a backslash before its character at `index`. */
function escapeAt(str: string, index: number): string {
  return `${str.slice(0, index)}\\${str.slice(index)}`
}

/** Puts a backslash before the character at `index` of the line `written` joins into, when that character is text. */
function escapeInLine(written: readonly Atom[], index: number): void {
  let offset = 0
  for (const atom of written) {
    if (index < offset + atom.str.length) {
      if (atom.role === "text") atom.str = escapeAt(atom.str, index - offset)
      return
    }
    offset += atom.str.length
  }
}

/** The line `written` joins into. */
function joined(written: readonly Atom[]): string {
  return written.map((atom) => atom.str).join("")
}

/** Escapes a `!` that ends a text and stands right before a `[`, which would make the bracket an image. */
function escapeBangs(atoms: readonly Atom[]): void {
  atoms.forEach((atom, index) => {
    if (atom.role !== "text" || !atom.str.endsWith("!")) return
    let next = index + 1
    while (next < atoms.length && atoms[next]!.str === "") next += 1
    if (atoms[next]?.str.startsWith("[")) atom.str = escapeAt(atom.str, atom.str.length - 1)
  })
}

/** Escapes the `#` run at the end of a heading's line that would be its closing sequence. */
function escapeClosingHashes(written: readonly Atom[]): void {
  const found = CLOSING_HASHES.exec(joined(written))
  if (found !== null) escapeInLine(written, found.index + found[1]!.length)
}

/**
 * One line of a block's text: its first space as an entity, which Markdown strips, and what would open or change a block escaped.
 * The last line's last space is an entity too; a line a hard break ends keeps its space, which the break does not strip.
 */
function renderLine(
  line: readonly Atom[],
  position: { afterBreak: boolean; beforeBreak: boolean },
  heading: boolean,
): string {
  const written = line.filter((atom) => atom.str !== "")
  const first = written[0]
  const last = written.at(-1)
  if (first === undefined || last === undefined) return ""
  if (first.role === "text" && startsWithSpace(first.str)) first.str = spaceEntity(first.str[0]!) + first.str.slice(1)
  else if (!heading) {
    const index = lineStartEscapeIndex(joined(written), position.afterBreak)
    if (index !== undefined) escapeInLine(written, index)
  }
  if (!position.beforeBreak && last.role === "text" && endsWithSpace(last.str)) {
    last.str = last.str.slice(0, -1) + spaceEntity(last.str.at(-1)!)
  }
  if (heading) escapeClosingHashes(written)
  return joined(written)
}

/** The lines of `atoms`, split at its hard breaks, written and joined again by them. A heading is one line, which no block marker can change. */
export function renderLines(atoms: readonly Atom[], heading: boolean): string {
  escapeBangs(atoms)
  const lines: Atom[][] = [[]]
  for (const atom of atoms) {
    if (atom.role === "break") lines.push([])
    else lines.at(-1)!.push(atom)
  }
  return lines
    .map((line, index) => renderLine(line, { afterBreak: index > 0, beforeBreak: index < lines.length - 1 }, heading))
    .join(HARD_BREAK)
}
