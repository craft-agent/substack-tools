import { describe, expect, test } from "bun:test"
import { doc, p, text } from "../document/builders.testing"
import { FIXTURES, kept } from "../document/fixtures.testing"
import type { DocNode } from "../document/node"
import { documentToMarkdown } from "../document/to-markdown"
import { PROFILE_URL } from "../substack/client"
import { toolError } from "../substack/client.testing"
import { ownCall } from "../substack/own-publication.testing"
import { draftReply, viewArgs, viewUrl } from "./drafts.testing"
import { draftReadOutput } from "./schemas"
import { readDraft } from "./view"

/** What `view` makes of draft 7 whose reply holds `body` as its `draft_body`. */
async function viewed(body: unknown) {
  return readDraft(
    viewArgs(),
    ownCall(() => draftReply(7, body)),
  )
}

/** A body that is no document, with a made-up text that must never come back in a message. */
const SECRET = "made-up-secret-words"

describe("the body of a draft", () => {
  const document = doc(p(text("Hello there.")))

  test.each([
    ["a JSON string", JSON.stringify(document)],
    ["an object", document],
  ])("is read as %s", async (_name, body) => {
    const result = await viewed(body)
    expect(result.markdown).toBe("Hello there.\n")
    expect(result.omitted_blocks).toBe(0)
  })

  test.each([
    ["null", null],
    ["absent", undefined],
    ["blank text", " \n\t "],
    ["an empty string", ""],
  ])("is an empty document when it is %s", async (_name, body) => {
    const result = await viewed(body)
    expect(result).toMatchObject({ markdown: "", omitted_blocks: 0, kept: 0, kept_types: [], clipped: [] })
    expect(draftReadOutput.safeParse(result).success).toBe(true)
  })

  test("is an empty document when the reply has no `draft_body` at all", async () => {
    const reply = draftReply(7, undefined)
    delete reply.draft_body
    const result = await readDraft(
      viewArgs(),
      ownCall(() => reply),
    )
    expect(result.markdown).toBe("")
  })

  test.each([
    ["not JSON", `not json ${SECRET}`],
    ["JSON that is no document", JSON.stringify({ type: "paragraph", text: SECRET })],
    ["JSON text", JSON.stringify(SECRET)],
    ["JSON null", "null"],
    ["a number", 5],
    ["a list", [SECRET]],
    ["a document with an unnamed node", { type: "doc", content: [{ type: "", text: SECRET }] }],
    ["a document with a key no Markdown can say", { type: "doc", note: SECRET }],
  ])("%s is an upstream_error that never echoes it", async (_name, body) => {
    const call = ownCall(() => draftReply(7, body))
    const error = await toolError(readDraft(viewArgs(), call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toEqual({ reason: "unexpected_document" })
    expect(error.message).not.toContain(SECRET)
    expect(call.requests).toEqual([PROFILE_URL, viewUrl(7)])
  })
})

describe("the Markdown of a draft", () => {
  test.each(Object.entries(FIXTURES))("of the `%s` fixture is the converter's", async (_name, fixture) => {
    const expected = documentToMarkdown(fixture)
    const result = await viewed(JSON.stringify(fixture))
    expect(result.markdown).toBe(expected.markdown)
    expect(result.kept).toBe(expected.kept.length)
    expect(result.omitted_blocks).toBe(0)
    expect(result.clipped).toEqual([])
    expect(draftReadOutput.safeParse(result).success).toBe(true)
  })

  test("counts the nodes carried in markers and names their types in order", async () => {
    const expected = documentToMarkdown(kept).kept.map((node) => node.type)
    const result = await viewed(kept)
    expect(result.kept).toBeGreaterThan(0)
    expect(result.kept_types).toEqual(expected)
    expect(result.kept_types).toEqual(expect.arrayContaining(["button", "subscribeWidget", "paywall"]))
    expect(result.clipped).toEqual([])
  })

  test("names at most 50 types, and says the list was cut", async () => {
    const paywalls: DocNode[] = Array.from({ length: 60 }, () => ({ type: "paywall" }))
    const result = await viewed(doc(...paywalls))
    expect(result.kept).toBe(60)
    expect(result.kept_types).toEqual(Array(50).fill("paywall"))
    expect(result.clipped).toEqual(["kept_types"])
    expect(draftReadOutput.safeParse(result).success).toBe(true)
  })

  test("names exactly 50 types without saying anything was cut", async () => {
    const paywalls: DocNode[] = Array.from({ length: 50 }, () => ({ type: "paywall" }))
    const result = await viewed(doc(...paywalls))
    expect(result.kept_types).toHaveLength(50)
    expect(result.clipped).toEqual([])
  })

  test("cuts a type that is long and says so", async () => {
    const result = await viewed(doc({ type: `${"x".repeat(60)}\nlong` }))
    expect(result.kept_types).toEqual(["x".repeat(40)])
    expect(result.clipped).toEqual(["kept_types"])
  })
})
