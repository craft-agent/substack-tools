/** The code points `markdown-it` counts as whitespace when it decides whether a delimiter run can open or close. */
const WHITESPACE_CODES: ReadonlySet<number> = new Set([9, 10, 11, 12, 13, 32, 160, 5760, 8239, 8287, 12288])

/** The first and last code point of the range of Unicode spaces, `U+2000` to `U+200A`, that `markdown-it` counts as whitespace besides the ones above. */
const SPACES_FROM = 0x2000
const SPACES_TO = 0x200a

/** The ASCII characters CommonMark counts as punctuation. */
const ASCII_PUNCTUATION = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"

/** A Unicode punctuation or symbol character, which `markdown-it` counts as punctuation too. */
const UNICODE_PUNCTUATION = /^[\p{P}\p{S}]$/u

/** The first code point of `text`, or `undefined` when it is empty. */
export function firstCodePoint(text: string): string | undefined {
  const code = text.codePointAt(0)
  return code === undefined ? undefined : String.fromCodePoint(code)
}

/** The last code point of `text`, or `undefined` when it is empty. */
export function lastCodePoint(text: string): string | undefined {
  const points = [...text.slice(-2)]
  return points.at(-1)
}

/** Whether `character` is whitespace to a delimiter run. */
export function isFlankingWhitespace(character: string): boolean {
  const code = character.codePointAt(0)!
  return WHITESPACE_CODES.has(code) || (code >= SPACES_FROM && code <= SPACES_TO)
}

/** Whether `character` is punctuation to a delimiter run. */
export function isFlankingPunctuation(character: string): boolean {
  return ASCII_PUNCTUATION.includes(character) || UNICODE_PUNCTUATION.test(character)
}

/**
 * Whether a delimiter run can open emphasis, as CommonMark's left-flanking
 * rule says: `before` and `next` are the characters outside and inside it, and
 * `undefined` is the end of a line.
 */
export function canOpen(before: string | undefined, next: string | undefined): boolean {
  if (next === undefined || isFlankingWhitespace(next)) return false
  if (!isFlankingPunctuation(next)) return true
  return before === undefined || isFlankingWhitespace(before) || isFlankingPunctuation(before)
}

/**
 * Whether a delimiter run can close emphasis, as CommonMark's right-flanking
 * rule says: `last` and `after` are the characters inside and outside it, and
 * `undefined` is the end of a line.
 */
export function canClose(last: string | undefined, after: string | undefined): boolean {
  if (last === undefined || isFlankingWhitespace(last)) return false
  if (!isFlankingPunctuation(last)) return true
  return after === undefined || isFlankingWhitespace(after) || isFlankingPunctuation(after)
}
