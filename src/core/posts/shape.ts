import { z } from "zod"
import { isRecord } from "../describe"
import { clipCodePoints, oneLine } from "../substack/clip"
import { WEB_PROTOCOLS } from "../substack/publications"

/** The most code points of a title or a subtitle a result keeps. */
export const MAX_TITLE = 300

/** The most code points of a preview a result keeps. */
export const MAX_PREVIEW = 300

/** The most code points of an author's name a result keeps. */
export const MAX_NAME = 100

/** The most authors of a post a result keeps. */
export const MAX_AUTHORS = 10

/** The most code points of an audience or a type a result keeps. */
export const MAX_LABEL = 40

/** The longest link a result keeps, in characters. */
const MAX_URL_LENGTH = 2000

/** The order `clipped` lists the fields in. */
const CLIPPED_ORDER = ["title", "subtitle", "preview", "audience", "type", "authors"]

const countSchema = z.number().int().min(0).nullable()

/** One post as an archive lists it; a field Substack does not give is null. */
export const postSchema = z.object({
  id: z.number().int().describe("Substack's id of the post."),
  title: z.string().nullable(),
  subtitle: z.string().nullable(),
  url: z.string().nullable().describe("The post's canonical link."),
  date: z.string().nullable().describe("When the post was published, ISO 8601 in UTC."),
  audience: z.string().nullable().describe("Who may read it, such as `everyone` or `only_paid`."),
  type: z.string().nullable().describe("The kind of post, such as `newsletter`."),
  authors: z.array(z.string()).describe("The names of the authors."),
  words: z.number().int().min(0).nullable().describe("The length of the post in words."),
  preview: z.string().nullable().describe("The start of the post's text, or its description."),
  counts: z.object({ comments: countSchema, reactions: countSchema, restacks: countSchema }),
  clipped: z
    .array(z.string())
    .describe('The fields that were cut: "title", "subtitle", "preview", "audience", "type" or "authors".'),
})

/** One post, as `postSchema` describes it. */
export type Post = z.infer<typeof postSchema>

/** What `shapePost` can be told. */
export type ShapeOptions = {
  /** Leave the preview out (`preview` null, never in `clipped`); true by default. */
  preview?: boolean
}

/** Whether `value` is an integer above zero, such as the id of a post. */
export function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null
  return oneLine(value) || null
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null
}

function link(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH) return null
  try {
    return WEB_PROTOCOLS.has(new URL(value).protocol) ? value : null
  } catch {
    return null
  }
}

/** `value` as ISO 8601 in UTC when it is text that parses as a date, else null. */
export function isoDate(value: unknown): string | null {
  if (typeof value !== "string") return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** The names of `bylines` that hold one, each cut to `MAX_NAME` and at most `MAX_AUTHORS` of them; `cut` when a name was cut or names were dropped. */
function authorsOf(bylines: unknown): { names: string[]; cut: boolean } {
  const all: string[] = []
  let cut = false
  for (const byline of Array.isArray(bylines) ? bylines : []) {
    const name = text(isRecord(byline) ? byline.name : null)
    if (name === null) continue
    const clipped = clipCodePoints(name, MAX_NAME)
    cut ||= clipped.cut
    all.push(clipped.text)
  }
  return { names: all.slice(0, MAX_AUTHORS), cut: cut || all.length > MAX_AUTHORS }
}

/**
 * A post as an archive item gives it (`raw` must hold its `id`), with every
 * text on one line and cut to the sizes above. `clipped` names what was cut.
 * Whatever Substack leaves out, or gives as another type, is null.
 */
export function shapePost(raw: Record<string, unknown>, options: ShapeOptions = {}): Post {
  const clipped: string[] = []
  const clip = (name: string, value: unknown, max: number): string | null => {
    const full = text(value)
    if (full === null) return null
    const result = clipCodePoints(full, max)
    if (result.cut) clipped.push(name)
    return result.text
  }
  const title = clip("title", raw.title, MAX_TITLE)
  const subtitle = clip("subtitle", raw.subtitle, MAX_TITLE)
  const preview =
    options.preview === false
      ? null
      : clip("preview", text(raw.truncated_body_text) === null ? raw.description : raw.truncated_body_text, MAX_PREVIEW)
  const audience = clip("audience", raw.audience, MAX_LABEL)
  const type = clip("type", raw.type, MAX_LABEL)
  const authors = authorsOf(raw.publishedBylines)
  if (authors.cut) clipped.push("authors")
  return {
    id: raw.id as number,
    title,
    subtitle,
    url: link(raw.canonical_url),
    date: isoDate(raw.post_date),
    audience,
    type,
    authors: authors.names,
    words: count(raw.wordcount),
    preview,
    counts: { comments: count(raw.comment_count), reactions: count(raw.reaction_count), restacks: count(raw.restacks) },
    clipped: CLIPPED_ORDER.filter((name) => clipped.includes(name)),
  }
}
