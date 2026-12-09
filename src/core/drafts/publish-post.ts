import { clipLine } from "../substack/clip"
import type { OwnPublication } from "../substack/own-publication"
import type { DraftPublishOutput } from "./publish-schemas"

/** The most code points of a post's slug a result keeps. */
const MAX_SLUG_LENGTH = 200

/** The longest link a result keeps, in characters. */
const MAX_URL_LENGTH = 2000

/** What the note of a result says of a post that was published, and of what the email was. */
const PUBLISHED_NOTE = "The post is public now"
const EMAILED_NOTE = `${PUBLISHED_NOTE}, and Substack was asked to email it to subscribers. Neither can be undone.`
const NOT_EMAILED_NOTE = `${PUBLISHED_NOTE}, and no email was asked for. Publishing cannot be undone.`

/** The slug the reply gives: text with something in it, on one line and cut; else null. */
function slugOf(value: unknown): string | null {
  if (typeof value !== "string") return null
  return clipLine(value, MAX_SLUG_LENGTH).text || null
}

/** The canonical link the reply gives when it is an `https:` address of a reasonable length; else null. */
function canonicalUrlOf(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH) return null
  try {
    return new URL(value).protocol === "https:" ? value : null
  } catch {
    return null
  }
}

/** The post a published draft became: its id, the slug and the link as the reply gives them, or the link its slug makes. */
export function postOf(reply: Record<string, unknown>, own: OwnPublication, id: number): DraftPublishOutput["post"] {
  const slug = slugOf(reply.slug)
  const url =
    canonicalUrlOf(reply.canonical_url) ?? (slug === null ? null : `https://${own.host}/p/${encodeURIComponent(slug)}`)
  return { id, slug, url }
}

/** The note of a result: the post is public, whether an email was asked for, and that neither can be undone. */
export function noteOf(sendEmail: boolean): string {
  return sendEmail ? EMAILED_NOTE : NOT_EMAILED_NOTE
}
