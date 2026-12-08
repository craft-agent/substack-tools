import { describe, expect, test } from "bun:test"
import { sameJson } from "./canonical"
import { awkward, kept, lists, media, prose } from "./fixtures.testing"
import {
  AWKWARD_EXPECTED,
  KEPT_EXPECTED,
  LISTS_EXPECTED,
  MEDIA_EXPECTED,
  PROSE_EXPECTED,
} from "./fixtures.markdown.testing"
import { markdownToDocument } from "./from-markdown"
import type { DocNode } from "./node"
import { documentToMarkdown, joinBlocks } from "./to-markdown"

/** Each fixture with its name, the Markdown it is expected to give and the number of nodes carried whole. */
const CASES: ReadonlyArray<[string, DocNode, string, number]> = [
  ["prose", prose, PROSE_EXPECTED, 0],
  ["lists", lists, LISTS_EXPECTED, 0],
  ["media", media, MEDIA_EXPECTED, 0],
  ["kept", kept, KEPT_EXPECTED, 9],
  ["awkward", awkward, AWKWARD_EXPECTED, 0],
]

describe("documentToMarkdown fixtures", () => {
  for (const [name, fixture, expected, carried] of CASES) {
    describe(name, () => {
      const result = documentToMarkdown(fixture)

      test("is written as its expected Markdown", () => {
        expect(result.markdown).toBe(expected)
      })

      test("reads back as the fixture, and what it carries in markers is what the reader reads from them", () => {
        const read = markdownToDocument(result.markdown, { like: fixture })
        expect(sameJson(read.document, fixture)).toBe(true)
        expect(sameJson(read.kept, result.kept)).toBe(true)
        expect(read.unconverted).toEqual([])
        expect(result.kept).toHaveLength(carried)
      })

      test("lists its blocks, which are the body when joined", () => {
        expect(`${result.blocks.join("\n\n")}\n`).toBe(result.markdown)
        expect(joinBlocks(result.blocks)).toBe(result.markdown)
        expect(result.blocks).toHaveLength(fixture.content!.length)
      })
    })
  }

  test("no blocks join to an empty body, and one block to itself with a line break", () => {
    expect(joinBlocks([])).toBe("")
    expect(joinBlocks(["a"])).toBe("a\n")
    expect(joinBlocks(["a", "b"])).toBe("a\n\nb\n")
  })

  test("media carries nothing whole: its footnote is the last block, where the reader puts it", () => {
    expect(media.content!.at(-1)!.type).toBe("footnote")
    expect(documentToMarkdown(media).kept).toEqual([])
  })

  test("the kept fixture carries its unknown blocks, its empty paragraph, its marked texts and its image with a link in its caption", () => {
    const result = documentToMarkdown(kept)
    expect(result.kept).toEqual(kept.content!.slice(0, 9))
  })
})
