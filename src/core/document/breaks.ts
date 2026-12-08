/** A wide East Asian character: kanji, kana, CJK punctuation and full-width forms. */
const WIDE_CHARACTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303F\uFF00-\uFFEF]/u

/** The last code point of `text`, which must not be empty. */
function lastCodePoint(text: string): string {
  return [...text.slice(-2)].at(-1)!
}

/** The first code point of `text`, which must not be empty. */
function firstCodePoint(text: string): string {
  return [...text.slice(0, 2)][0]!
}

/**
 * Whether a soft line break between the text `before` and the text `after`
 * leaves no space: both sides are text and the characters next to the break
 * are wide, so the lines of a Japanese sentence join as they are read.
 */
export function joinsWithoutSpace(before: string | undefined, after: string | undefined): boolean {
  if (before === undefined || before === "" || after === undefined || after === "") return false
  return WIDE_CHARACTER.test(lastCodePoint(before)) && WIDE_CHARACTER.test(firstCodePoint(after))
}
