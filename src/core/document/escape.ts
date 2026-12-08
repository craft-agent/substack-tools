/** Characters that are syntax wherever they stand in a line. */
const ALWAYS_ESCAPED: ReadonlySet<string> = new Set(["\\", "`", "*", "[", "]", "<", "~", "^"])

/** What follows an `&` that `markdown-it` reads as a character reference: `&name;`, `&#12;` or `&#x1f;`. */
const REFERENCE = "&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});"

/** A character reference at the position `lastIndex` of a text. */
const REFERENCE_AT = new RegExp(REFERENCE, "y")

/** Every character reference in a text. */
const REFERENCES = new RegExp(REFERENCE, "g")

/** A character reference anywhere in a text. */
const ANY_REFERENCE = new RegExp(REFERENCE)

/** A letter or a digit, between which an underscore is never emphasis. */
const WORD_CHARACTER = /^[\p{L}\p{N}]$/u

/** What a line's first space or tab is written as, since Markdown strips it. */
const SPACE_ENTITIES: Readonly<Record<string, string>> = { " ": "&#32;", "\t": "&#9;" }

/** A line that starts with a space or a tab. */
const LEADING_SPACE = /^[ \t]/

/** A line that ends with a space or a tab. */
const TRAILING_SPACE = /[ \t]$/

/** The shortest run of `-` that is a rule on a line of its own, and the shortest that underlines a paragraph line. */
const RULE_LENGTH = 3
const UNDERLINE_LENGTH = 2

/** The longest number an ordered list item may start with. */
const MAX_MARKER_DIGITS = 9

/** The rules of a line start, each the marker that would open or change a block; the first that matches wins. */
const LINE_START_RULES: ReadonlyArray<{ pattern: RegExp; at: (found: RegExpExecArray) => number }> = [
  { pattern: /^#{1,6}(?=[ \t]|$)/, at: () => 0 },
  { pattern: /^>/, at: () => 0 },
  { pattern: /^[-+](?=[ \t]|$)/, at: () => 0 },
  { pattern: new RegExp(`^-{${RULE_LENGTH},}[ \\t]*$`), at: () => 0 },
  { pattern: new RegExp(`^(\\d{1,${MAX_MARKER_DIGITS}})[.)](?=[ \\t]|$)`), at: (found) => found[1]!.length },
  { pattern: /^\$\$/, at: () => 0 },
  { pattern: /^:::/, at: () => 0 },
]

/** The rules that matter only for a line after a hard break, where the line above it is a paragraph line a Setext underline would turn into a heading. */
const UNDERLINE_RULES: ReadonlyArray<RegExp> = [new RegExp(`^-{${UNDERLINE_LENGTH},}[ \\t]*$`), /^=+[ \t]*$/]

/** A destination that needs no `<…>`: no whitespace, control character, angle bracket or backslash. */
const BARE_DESTINATION = /^[^\s\u0000-\u001f\u007f<>\\]*$/

/** Whether `character` is a letter or a digit. */
function isWordCharacter(character: string | undefined): boolean {
  return character !== undefined && WORD_CHARACTER.test(character)
}

/** Whether `text` has a character reference at `index`. */
function referenceAt(text: string, index: number): boolean {
  REFERENCE_AT.lastIndex = index
  return REFERENCE_AT.test(text)
}

/**
 * `text` with a backslash before each character a reader would take for
 * syntax wherever it stands: `\`, `` ` ``, `*`, `[`, `]`, `<`, `~`, `^`, an
 * underscore unless it is between two letters or digits (`a_b` is not
 * emphasis), an `&` that starts a character reference, and a `!` before `[`.
 * The start of a line has more rules, in `lineStartEscape`.
 */
export function escapeText(text: string): string {
  let escaped = ""
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!
    if (ALWAYS_ESCAPED.has(character)) escaped += `\\${character}`
    else if (character === "_") {
      escaped += isWordCharacter(text[index - 1]) && isWordCharacter(text[index + 1]) ? character : "\\_"
    } else if (character === "&") escaped += referenceAt(text, index) ? "\\&" : character
    else if (character === "!") escaped += text[index + 1] === "[" ? "\\!" : character
    else escaped += character
  }
  return escaped
}

/** `text` with the `&` that starts a character reference escaped, the one escape a destination and a title need besides their own. */
function escapeReferences(text: string): string {
  return text.replace(REFERENCES, (found) => `\\${found}`)
}

/** The index in `line`, the written start of a line, of the character to put a backslash before so the line does not open or change a block; `undefined` when none. */
export function lineStartEscapeIndex(line: string, afterBreak: boolean): number | undefined {
  for (const { pattern, at } of LINE_START_RULES) {
    const found = pattern.exec(line)
    if (found !== null) return at(found)
  }
  if (afterBreak && UNDERLINE_RULES.some((pattern) => pattern.test(line))) return 0
  return undefined
}

/** The entity that stands for the space or tab `character`. */
export function spaceEntity(character: string): string {
  return SPACE_ENTITIES[character]!
}

/** Whether a line starts with a space or a tab. */
export function startsWithSpace(line: string): boolean {
  return LEADING_SPACE.test(line)
}

/** Whether a line ends with a space or a tab. */
export function endsWithSpace(line: string): boolean {
  return TRAILING_SPACE.test(line)
}

/** The destination of a link or an image as written, or `undefined` when it holds a line break, which no destination can. */
export function formatDestination(destination: string): string | undefined {
  if (/[\n\r]/.test(destination)) return undefined
  if (BARE_DESTINATION.test(destination) && !ANY_REFERENCE.test(destination) && isBalanced(destination)) {
    return destination
  }
  return `<${escapeReferences(destination.replace(/[<>\\]/g, "\\$&"))}>`
}

/** Whether every parenthesis of `text` has its partner, so a destination may hold them bare. */
function isBalanced(text: string): boolean {
  let depth = 0
  for (const character of text) {
    if (character === "(") depth += 1
    else if (character === ")") depth -= 1
    if (depth < 0) return false
  }
  return depth === 0
}

/** `title` as the quoted title of a link or an image. */
export function formatTitle(title: string): string {
  return `"${escapeReferences(title.replace(/["\\]/g, "\\$&"))}"`
}

/** The longest run of `character` in `text`; 0 when there is none. */
export function longestRun(text: string, character: string): number {
  let longest = 0
  let current = 0
  for (const next of text) {
    current = next === character ? current + 1 : 0
    longest = Math.max(longest, current)
  }
  return longest
}

/** A backtick fence one longer than any run of backticks in `code`, and at least `shortest` long. */
export function backtickFence(code: string, shortest = 1): string {
  return "`".repeat(Math.max(shortest, longestRun(code, "`") + 1))
}

/** `code` as an inline code span: a backtick fence one longer than any run inside, and a space each side where the code starts or ends with a backtick or a space. */
export function codeSpan(code: string): string {
  const fence = backtickFence(code)
  const padded = /[^ ]/.test(code) && /^[ `]|[ `]$/.test(code)
  return padded ? `${fence} ${code} ${fence}` : `${fence}${code}${fence}`
}
