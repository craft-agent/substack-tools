import { describe, expect, test } from "bun:test"
import { doc, p, text } from "../document/builders.testing"
import type { DocNode } from "../document/node"
import { documentToMarkdown } from "../document/to-markdown"
import { ownCall } from "../substack/own-publication.testing"
import { draftReply, viewArgs } from "./drafts.testing"
import { draftReadOutput } from "./schemas"
import { MAX_DRAFT_MARKDOWN, readDraft } from "./view"

/** What `view` makes of draft 7 whose body is `document`. */
async function viewed(document: DocNode) {
  return readDraft(
    viewArgs(),
    ownCall(() => draftReply(7, JSON.stringify(document))),
  )
}

/** The length of each paragraph of a long body, and how many of them fit: `1 + 100k + 2(k - 1)` is at most the limit for `k` of 392. */
const PARAGRAPH = 100
const PARAGRAPHS = 400
const FITTING_PARAGRAPHS = 392

describe("a long body", () => {
  const paragraphs = Array.from({ length: PARAGRAPHS }, (_, index) => p(text(String(index).padEnd(PARAGRAPH, "x"))))
  const full = documentToMarkdown(doc(...paragraphs))

  test("is cut between blocks, and says how many are missing", async () => {
    const result = await viewed(doc(...paragraphs))
    expect(result.markdown).toBe(`${full.blocks.slice(0, FITTING_PARAGRAPHS).join("\n\n")}\n`)
    expect(result.markdown.length).toBeLessThanOrEqual(MAX_DRAFT_MARKDOWN)
    expect(result.markdown.endsWith(`${"x".repeat(PARAGRAPH - 3)}\n`)).toBe(true)
    expect(result.omitted_blocks).toBe(PARAGRAPHS - FITTING_PARAGRAPHS)
    expect(result.clipped).toEqual(["markdown"])
    expect(draftReadOutput.safeParse(result).success).toBe(true)
  })

  test("re-joined is a prefix of the full Markdown, which goes on with the next block", async () => {
    const { markdown } = await viewed(doc(...paragraphs))
    const joined = markdown.slice(0, -1)
    expect(full.markdown.startsWith(joined)).toBe(true)
    expect(full.markdown.slice(joined.length)).toStartWith(`\n\n${full.blocks[FITTING_PARAGRAPHS]}`)
  })

  test("still counts the nodes of the whole body", async () => {
    const markers: DocNode[] = Array.from({ length: 3 }, () => ({ type: "paywall" }))
    const result = await viewed(doc(...paragraphs, ...markers))
    expect(result.omitted_blocks).toBe(PARAGRAPHS + 3 - FITTING_PARAGRAPHS)
    expect(result.kept).toBe(3)
    expect(result.kept_types).toEqual(["paywall", "paywall", "paywall"])
    expect(result.clipped).toEqual(["markdown"])
  })

  test("names both when the Markdown and the types were cut, in that order", async () => {
    const markers: DocNode[] = Array.from({ length: 51 }, () => ({ type: "paywall" }))
    const result = await viewed(doc(...paragraphs, ...markers))
    expect(result.clipped).toEqual(["markdown", "kept_types"])
  })
})

describe("the limit on a body", () => {
  test("a body of exactly 40,000 characters is not cut", async () => {
    const document = doc(p(text("x".repeat(MAX_DRAFT_MARKDOWN - 1))))
    const result = await viewed(document)
    expect(result.markdown).toHaveLength(MAX_DRAFT_MARKDOWN)
    expect(result.markdown).toBe(documentToMarkdown(document).markdown)
    expect(result.omitted_blocks).toBe(0)
    expect(result.clipped).toEqual([])
  })

  test("characters are counted as code points", async () => {
    const result = await viewed(doc(p(text("😀".repeat(MAX_DRAFT_MARKDOWN - 1)))))
    expect(result.omitted_blocks).toBe(0)
    expect(Array.from(result.markdown)).toHaveLength(MAX_DRAFT_MARKDOWN)
  })

  test("a body one character over, in one block, leaves nothing and omits the block", async () => {
    const result = await viewed(doc(p(text("x".repeat(MAX_DRAFT_MARKDOWN)))))
    expect(result.markdown).toBe("")
    expect(result.omitted_blocks).toBe(1)
    expect(result.clipped).toEqual(["markdown"])
  })

  test("a first block over the limit leaves nothing even when later blocks are short", async () => {
    const result = await viewed(doc(p(text("x".repeat(MAX_DRAFT_MARKDOWN))), p(text("short")), p(text("shorter"))))
    expect(result.markdown).toBe("")
    expect(result.omitted_blocks).toBe(3)
  })

  test("a block that would not fit ends the Markdown, though a later one would", async () => {
    const result = await viewed(doc(p(text("first")), p(text("x".repeat(MAX_DRAFT_MARKDOWN))), p(text("short"))))
    expect(result.markdown).toBe("first\n")
    expect(result.omitted_blocks).toBe(2)
  })
})
