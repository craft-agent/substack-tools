import { canClose, canOpen, firstCodePoint, lastCodePoint } from "./flanking"
import { codeSpan, escapeText, formatDestination } from "./escape"
import { plainTextOf, type GroupPiece, type Piece } from "./inline-pieces"

/** What a hard line break is written as: a backslash, then the line break. */
export const HARD_BREAK = "\\\n"

/** The delimiter of each mark that has one around text. */
const MARK_DELIMITERS: Readonly<Record<string, string>> = {
  em: "*",
  strong: "**",
  strikethrough: "~~",
  subscript: "~",
  superscript: "^",
}

/** The tag of each mark. */
const TAGS: Readonly<Record<string, string>> = {
  em: "em",
  strong: "strong",
  strikethrough: "s",
  subscript: "sub",
  superscript: "sup",
  code: "code",
}

/** The marks whose delimiter is a single character the parser does not weigh by flanking. */
const LITERAL_DELIMITER_MARKS: ReadonlySet<string> = new Set(["subscript", "superscript"])

/** How many times a line is laid out again with the marks that failed written as tags, before every one left is. */
const MAX_PASSES = 4

/** One piece of a line as it is written. */
export type Atom = {
  str: string
  /** `text` is escaped text; `delimiter` a mark's delimiter; `tag` its tag; `break` a hard break; `raw` anything else, written as it is. */
  role: "text" | "delimiter" | "tag" | "raw" | "break"
  /** The character of a delimiter, and which end of its mark it is. */
  char?: string
  edge?: "open" | "close"
}

/** The atom of Markdown written as it is. */
const raw = (str: string): Atom => ({ str, role: "raw" })

/** Appends the atoms of `pieces` to `atoms`, setting each group's `open` and `close`. */
function flatten(pieces: readonly Piece[], atoms: Atom[]): void {
  for (const piece of pieces) {
    if (piece.kind === "text") atoms.push({ str: escapeText(piece.text), role: "text" })
    else if (piece.kind === "raw") atoms.push(raw(piece.text))
    else if (piece.kind === "break") atoms.push({ str: HARD_BREAK, role: "break" })
    else flattenGroup(piece, atoms)
  }
}

/** Appends the atoms of `group`, its mark as a link, a code span, a tag or a delimiter. */
function flattenGroup(group: GroupPiece, atoms: Atom[]): void {
  const { type } = group.mark
  if (type === "link") {
    group.open = atoms.length
    atoms.push(raw("["))
    flatten(group.children, atoms)
    group.close = atoms.length
    atoms.push(raw(`](${formatDestination(String(group.mark.attrs?.href))})`))
  } else if (group.tag) {
    group.open = atoms.length
    atoms.push({ str: `<${TAGS[type]}>`, role: "tag" })
    flatten(group.children, atoms)
    group.close = atoms.length
    atoms.push({ str: `</${TAGS[type]}>`, role: "tag" })
  } else if (type === "code") {
    group.open = atoms.length
    group.close = atoms.length
    atoms.push(raw(codeSpan(plainTextOf(group.children) ?? "")))
  } else {
    const delimiter = MARK_DELIMITERS[type]!
    group.open = atoms.length
    atoms.push({ str: delimiter, role: "delimiter", char: delimiter[0]!, edge: "open" })
    flatten(group.children, atoms)
    group.close = atoms.length
    atoms.push({ str: delimiter, role: "delimiter", char: delimiter[0]!, edge: "close" })
  }
}

/** The nearest atom from `index` in the direction `step` that writes something, skipping delimiters of `char` when it is given. */
function nearest(atoms: readonly Atom[], index: number, step: 1 | -1, char?: string): Atom | undefined {
  for (let at = index + step; at >= 0 && at < atoms.length; at += step) {
    const atom = atoms[at]!
    if (atom.str === "" || (char !== undefined && atom.role === "delimiter" && atom.char === char)) continue
    return atom
  }
  return undefined
}

/** The character the parser sees next to the delimiter run at `index`, in the direction `step`, past the delimiters of the same character that run on. */
function neighbour(atoms: readonly Atom[], index: number, step: 1 | -1, char: string): string | undefined {
  const atom = nearest(atoms, index, step, char)
  if (atom === undefined) return undefined
  return step === 1 ? firstCodePoint(atom.str) : lastCodePoint(atom.str)
}

/** Whether `atom` is a delimiter of `char`, at the `edge` when one is named. */
function isDelimiter(atom: Atom | undefined, char: string, edge?: "open" | "close"): boolean {
  return atom?.role === "delimiter" && atom.char === char && (edge === undefined || atom.edge === edge)
}

/** Whether the delimiters of `group` read as its mark where they stand: they open and close by CommonMark's flanking rule, and no delimiter of the same character runs into them. */
function delimitersFit(atoms: readonly Atom[], group: GroupPiece): boolean {
  const { char } = atoms[group.open]!
  const before = nearest(atoms, group.open, -1)
  const after = nearest(atoms, group.close, 1)
  if (LITERAL_DELIMITER_MARKS.has(group.mark.type)) return !isDelimiter(before, char!) && !isDelimiter(after, char!)
  if (isDelimiter(before, char!, "close") || isDelimiter(after, char!, "open")) return false
  const opens = canOpen(neighbour(atoms, group.open, -1, char!), neighbour(atoms, group.open, 1, char!))
  return opens && canClose(neighbour(atoms, group.close, -1, char!), neighbour(atoms, group.close, 1, char!))
}

/** Writes the groups in `delimited` whose delimiters do not fit as tags; whether any was. */
function tagFailures(atoms: readonly Atom[], delimited: readonly GroupPiece[]): boolean {
  const failing = delimited.filter(
    (group) => !group.tag && group.mark.type in MARK_DELIMITERS && !delimitersFit(atoms, group),
  )
  for (const group of failing) group.tag = true
  return failing.length > 0
}

/**
 * The atoms of `pieces`, each mark in `groups` as its delimiter where it is
 * certain to read back, else as its tag. Tags change the characters around
 * the other delimiters, so a line is laid out again until none fails; after
 * `MAX_PASSES`, every delimiter left becomes a tag.
 */
export function layOut(pieces: readonly Piece[], groups: readonly GroupPiece[]): Atom[] {
  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    const atoms: Atom[] = []
    flatten(pieces, atoms)
    if (!tagFailures(atoms, groups)) return atoms
  }
  for (const group of groups) if (group.mark.type !== "link") group.tag = true
  const atoms: Atom[] = []
  flatten(pieces, atoms)
  return atoms
}
