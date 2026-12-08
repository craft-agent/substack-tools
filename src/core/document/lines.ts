/** The line break between the lines of a block's Markdown. */
export const LINE_BREAK = "\n"

/** The blank line between two blocks. */
export const BLOCK_SEPARATOR = `${LINE_BREAK}${LINE_BREAK}`

/** `text` with `first` before its first line and `rest` before each other line that has something on it. */
export function prefixLines(text: string, first: string, rest: string): string {
  return text
    .split(LINE_BREAK)
    .map((line, index) => {
      const prefix = index === 0 ? first : rest
      return line === "" ? prefix.trimEnd() : `${prefix}${line}`
    })
    .join(LINE_BREAK)
}

/** `text` as the content of a blockquote: each line after `> `, an empty line as `>`. */
export function quoteLines(text: string): string {
  return prefixLines(text, "> ", "> ")
}
