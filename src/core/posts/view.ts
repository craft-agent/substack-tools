import { isRecord } from "../describe"
import type { ToolError } from "../errors"
import type { SubstackCall } from "../substack/call"
import type { SubstackClient } from "../substack/client"
import { failure } from "../substack/client-reply"
import { UNTRUSTED_NOTE, clipCodePoints, oneLine } from "../substack/clip"
import { refuseForeignArguments, requireArgument } from "./arguments"
import { postRef, type PostRef } from "./refs"
import { MAX_LINKS, MAX_TEXT, type PostReadInput, type ViewOutput } from "./schemas"
import { isPositiveInteger, shapePost } from "./shape"
import { bodyText, countWords } from "./text"

/** The most code points of a publication's name a result keeps. */
const MAX_PUBLICATION_NAME = 100

/** The most code points of the account's membership a result keeps. */
const MAX_SUBSCRIPTION = 40

/** The share of a post's words below which the text that came is taken as cut at the paywall. */
const PAYWALL_RATIO = 0.9

/** The audience of a post anyone may read, paywall or not. */
const OPEN_AUDIENCE = "everyone"

/** The order `clipped` lists the fields in. */
const CLIPPED_ORDER = ["publication_name", "subscription", "text", "links"]

/** What the by-id read returns: the post with what Substack knows around it for this account. */
type Wrapper = { post: Record<string, unknown> } & Record<string, unknown>

/** The text and links a view returns, with how the text came and the words that came before it was cut. */
type Body = { body: ViewOutput["body"]; text: string; links: string[]; wordsReceived: number }

function unexpectedReply(): ToolError {
  return failure("upstream_error", "unexpected_reply", "Substack's reply for the post was not a post with an id.")
}

/** The wrapper `by-id` gives for the post `id`; `upstream_error` when it is not one. */
async function wrapperById(client: SubstackClient, id: number): Promise<Wrapper> {
  const reply = await client.get(`https://substack.com/api/v1/posts/by-id/${id}`)
  if (!isRecord(reply) || !isRecord(reply.post) || !isPositiveInteger(reply.post.id)) throw unexpectedReply()
  return reply as Wrapper
}

/**
 * The wrapper of the post `ref` names. A slug is looked up on its publication's
 * host only for the post's id, which is then read by id on `substack.com`: the
 * body never comes from the publication's own host, which on a custom domain
 * is whoever runs that domain. A lookup without an id is an `upstream_error`,
 * after one request.
 */
async function wrapperOf(client: SubstackClient, ref: PostRef): Promise<Wrapper> {
  if ("id" in ref) return wrapperById(client, ref.id)
  const lookup = await client.get(`https://${ref.host}/api/v1/posts/${encodeURIComponent(ref.slug)}`)
  if (!isRecord(lookup) || !isPositiveInteger(lookup.id)) throw unexpectedReply()
  return wrapperById(client, lookup.id)
}

/** `value` on one line and cut to `max`, null when it holds no text; `name` joins `clipped` when it was cut. */
function clipped(value: unknown, max: number, name: string, cut: Set<string>): string | null {
  if (typeof value !== "string") return null
  const line = oneLine(value)
  if (line === "") return null
  const result = clipCodePoints(line, max)
  if (result.cut) cut.add(name)
  return result.text
}

/** The text and links of the post: its body's, or when it has none its preview. Nothing is cut here. */
function bodyOf(post: Record<string, unknown>): Body {
  if (typeof post.body_html === "string" && post.body_html.trim() !== "") {
    const { text, links } = bodyText(post.body_html)
    if (text !== "") return { body: "full", text, links, wordsReceived: countWords(text) }
  }
  const preview = [post.truncated_body_text, post.description]
    .map((value) => (typeof value === "string" ? oneLine(value) : ""))
    .find((value) => value !== "")
  const text = preview ?? ""
  return { body: "preview", text, links: [], wordsReceived: countWords(text) }
}

/** How the text that came stands against the post's length, null for a post open to everyone. */
function paywallOf(post: Record<string, unknown>, wordsReceived: number): ViewOutput["paywall"] {
  const open = typeof post.audience !== "string" || post.audience.trim() === "" || post.audience === OPEN_AUDIENCE
  if (open) return null
  const words = isPositiveInteger(post.wordcount) ? post.wordcount : null
  return {
    ends_at_paywall: words === null ? null : wordsReceived < PAYWALL_RATIO * words,
    words_received: wordsReceived,
    words,
  }
}

/**
 * One post, read as far as the account is entitled: its text without markup
 * and the links in it, clipped, and for a post not open to everyone whether
 * the text ends at the paywall. A bad argument fails before any request; the
 * requests that find and read the post are one read.
 */
export async function readPost(args: PostReadInput, call: SubstackCall): Promise<ViewOutput> {
  refuseForeignArguments(args)
  const ref = postRef(requireArgument(args, "post"))
  const { account, result: wrapper } = await call({ account: args.account, kind: "read" }, (client) =>
    wrapperOf(client, ref),
  )

  const cut = new Set<string>()
  const publication = isRecord(wrapper.publication) ? wrapper.publication : {}
  const subscription = isRecord(wrapper.subscription) ? wrapper.subscription : {}
  const publicationName = clipped(publication.name, MAX_PUBLICATION_NAME, "publication_name", cut)
  const membership = clipped(subscription.membership_state, MAX_SUBSCRIPTION, "subscription", cut)
  const { body, text, links, wordsReceived } = bodyOf(wrapper.post)
  const clippedText = clipCodePoints(text, MAX_TEXT)
  if (clippedText.cut) cut.add("text")
  if (links.length > MAX_LINKS) cut.add("links")

  return {
    method: "view",
    account,
    note: UNTRUSTED_NOTE,
    post: shapePost(wrapper.post, { preview: false }),
    publication_name: publicationName,
    subscription: membership,
    text: clippedText.text,
    links: links.slice(0, MAX_LINKS),
    body,
    paywall: paywallOf(wrapper.post, wordsReceived),
    clipped: CLIPPED_ORDER.filter((name) => cut.has(name)),
  }
}
