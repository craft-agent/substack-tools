import { Parser } from "htmlparser2"
import { oneLine } from "../substack/clip"
import { WEB_PROTOCOLS } from "../substack/publications"

/** The longest link `bodyText` keeps, in characters. */
const MAX_LINK_LENGTH = 2000

/** The elements dropped with everything inside them. */
const DROPPED = new Set(["script", "style", "svg", "button", "form", "noscript"])

/** The elements that break the line where they start and where they end. */
const BLOCKS = new Set([
  "p",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "pre",
  "figure",
  "figcaption",
  "ul",
  "ol",
  "table",
  "tr",
])

/** The elements that break the line once, where they start: they have no content to end after. */
const LINE_BREAKS = new Set(["br", "hr"])

/** The elements that put a space after their content, so the cells of a row do not run together. */
const CELLS = new Set(["td", "th"])

/** `h1` to `h6`: the level is the number of `#` the line starts with. */
const HEADING = /^h([1-6])$/

/** A line that holds only the marker of a heading or a list item, which had no text to mark. */
const LONE_MARKER = /^(?:#{1,6}|-)$/

/** A raw line break in the markup, which HTML reads as a space outside `pre`. */
const RAW_NEWLINES = /[\r\n]+/g

/** A word of a text as Substack counts: at the word boundaries of the language, so a text written without spaces has words too. The locale is fixed so the machine's never enters. */
const WORDS = new Intl.Segmenter("en", { granularity: "word" })

/** The text of `html` without markup, and the links in it. */
export type BodyText = {
  text: string
  /** The `http` and `https` links of `<a>` elements, each once, in order of first appearance. */
  links: string[]
}

/** The link `href` names, trimmed, when it is an absolute web URL of a size a result may hold. */
function webLink(href: string | undefined): string | null {
  const link = href?.trim()
  if (link === undefined || link === "" || link.length > MAX_LINK_LENGTH) return null
  try {
    return WEB_PROTOCOLS.has(new URL(link).protocol) ? link : null
  } catch {
    return null
  }
}

/**
 * `raw` with each line folded to one line of single spaces and trimmed, a line
 * of only a heading's or a list item's marker taken for a blank one, and no
 * more than one blank line in a row.
 */
function finish(raw: string): string {
  const lines: string[] = []
  for (const line of raw.split("\n")) {
    const text = oneLine(line)
    const folded = LONE_MARKER.test(text) ? "" : text
    if (folded === "" && lines.at(-1) === "") continue
    lines.push(folded)
  }
  return lines.join("\n").trim()
}

/**
 * The text of a post's body without its markup, and the links in it. Scripts,
 * styles, graphics, buttons, forms and the like are dropped with what is
 * inside them; blocks, headings (`## `), list items (`- `) and images
 * (`[image: alt]`) keep their line structure. Nothing is clipped. Broken
 * markup, such as a body cut in the middle of an element, never throws.
 */
export function bodyText(html: string): BodyText {
  const parts: string[] = []
  const links = new Set<string>()
  let dropped = 0
  let preformatted = 0

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        if (DROPPED.has(name)) dropped++
        if (dropped > 0) return
        if (BLOCKS.has(name) || LINE_BREAKS.has(name)) parts.push("\n")
        const heading = HEADING.exec(name)
        if (heading !== null) parts.push(`${"#".repeat(Number(heading[1]))} `)
        else if (name === "li") parts.push("\n- ")
        else if (name === "pre") preformatted++
        else if (name === "a") {
          const link = webLink(attribs.href)
          if (link !== null) links.add(link)
        } else if (name === "img") {
          const alt = oneLine(attribs.alt ?? "")
          parts.push(alt === "" ? "[image]" : `[image: ${alt}]`)
        }
      },
      ontext(data) {
        if (dropped === 0) parts.push(preformatted > 0 ? data : data.replace(RAW_NEWLINES, " "))
      },
      onclosetag(name) {
        if (DROPPED.has(name)) {
          if (dropped > 0) dropped--
          return
        }
        if (dropped > 0) return
        if (name === "pre" && preformatted > 0) preformatted--
        if (BLOCKS.has(name)) parts.push("\n")
        else if (CELLS.has(name)) parts.push(" ")
      },
    },
    { decodeEntities: true },
  )
  parser.write(html)
  parser.end()
  return { text: finish(parts.join("")), links: [...links] }
}

/**
 * How many words `text` holds, counted as Substack counts its own `wordcount`:
 * the word-like segments at the word boundaries of the language, so a text
 * written without spaces between words (Japanese) is counted too, where
 * whitespace-separated tokens would count a sentence as one. `#`, `-` and bare
 * punctuation are no words. The dictionary behind the boundaries can differ
 * between runtimes, so the count of such a text can differ slightly.
 */
export function countWords(text: string): number {
  let count = 0
  for (const { isWordLike } of WORDS.segment(text)) if (isWordLike) count++
  return count
}
