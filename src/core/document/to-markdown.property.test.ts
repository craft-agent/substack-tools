import { describe, expect, test } from "bun:test"
import { canonicalJson, sameJson } from "./canonical"
import { markdownToDocument } from "./from-markdown"
import type { DocNode } from "./node"
import { MARK_ORDER } from "./shape"
import { documentToMarkdown } from "./to-markdown"
import { generateDocument } from "./to-markdown.testing"

/** The seed of the first generated document; the others follow it. */
const FIRST_SEED = 20_260_101

/** How many documents are generated. */
const DOCUMENTS = 400

/** The share of paragraphs of each kind that must stay readable. */
const MIN_READABLE = 0.9

/** The marks that have a Markdown form. */
const KNOWN_MARKS: ReadonlySet<string> = new Set(MARK_ORDER)

/** How many paragraphs of a kind there are, and how many of them are not inside a node carried whole. */
type Count = { total: number; readable: number }

/** Whether `child` is a text without a line break and with known marks only, a hard break or an anchor. */
function isPlainChild(child: DocNode): boolean {
  if (child.type === "hard_break" || child.type === "footnoteAnchor") return true
  const plain = child.type === "text" && !(child.text ?? "").includes("\n")
  return plain && (child.marks ?? []).every((mark) => KNOWN_MARKS.has(mark.type))
}

/** Whether `node` is a paragraph of plain children, with something in it. */
function isPlainParagraph(node: DocNode): boolean {
  return node.type === "paragraph" && (node.content?.length ?? 0) > 0 && node.content!.every(isPlainChild)
}

/** Whether `node` is a paragraph that starts with a text with an unknown mark and goes on with plain children, the first of them a text. */
function startsWithMarkedText(node: DocNode): boolean {
  const [first, second, ...rest] = node.content ?? []
  if (node.type !== "paragraph" || first?.type !== "text" || second?.type !== "text") return false
  const unknown = (first.marks ?? []).some((mark) => !KNOWN_MARKS.has(mark.type))
  return unknown && !(first.text ?? "").includes("\n") && isPlainChild(second) && rest.every(isPlainChild)
}

/** The plain paragraphs of `document` and those that start with a marked text, each counted with those not inside a node carried whole. */
function readableParagraphs(document: DocNode, kept: readonly DocNode[]): { plain: Count; marked: Count } {
  const carried = new Set(kept.map(canonicalJson))
  const counts = { plain: { total: 0, readable: 0 }, marked: { total: 0, readable: 0 } }
  const visit = (node: DocNode, inside: boolean): void => {
    const insideKept = inside || carried.has(canonicalJson(node))
    const count = isPlainParagraph(node) ? counts.plain : startsWithMarkedText(node) ? counts.marked : undefined
    if (count !== undefined) {
      count.total += 1
      if (!insideKept) count.readable += 1
    }
    for (const child of node.content ?? []) visit(child, insideKept)
  }
  visit(document, false)
  return counts
}

describe("documentToMarkdown on generated documents", () => {
  const seeds = Array.from({ length: DOCUMENTS }, (_, index) => FIRST_SEED + index)

  test("every document reads back as itself, with the nodes it carried as kept", () => {
    const failures: string[] = []
    for (const seed of seeds) {
      const document = generateDocument(seed)
      const written = documentToMarkdown(document)
      const read = markdownToDocument(written.markdown, { like: document })
      const joined = `${written.blocks.join("\n\n")}\n` === written.markdown
      if (!joined || !sameJson(read.document, document) || !sameJson(read.kept, written.kept)) {
        failures.push(`seed ${seed}: ${canonicalJson(document)}`)
      }
    }
    expect(failures).toEqual([])
  })

  test("the documents are not all alike: some carry nodes and some carry none", () => {
    const carried = seeds.map((seed) => documentToMarkdown(generateDocument(seed)).kept.length)
    expect(carried.some((count) => count === 0)).toBe(true)
    expect(carried.some((count) => count > 0)).toBe(true)
  })

  test("a plain paragraph stays Markdown, and so does one that starts with a marked text: more than 90% are not inside a marker", () => {
    const sums = { plain: { total: 0, readable: 0 }, marked: { total: 0, readable: 0 } }
    for (const seed of seeds) {
      const document = generateDocument(seed)
      const counts = readableParagraphs(document, documentToMarkdown(document).kept)
      for (const kind of ["plain", "marked"] as const) {
        sums[kind].total += counts[kind].total
        sums[kind].readable += counts[kind].readable
      }
    }
    expect(sums.plain.total).toBeGreaterThan(1000)
    expect(sums.marked.total).toBeGreaterThan(50)
    expect(sums.plain.readable / sums.plain.total).toBeGreaterThan(MIN_READABLE)
    expect(sums.marked.readable / sums.marked.total).toBeGreaterThan(MIN_READABLE)
  })

  test("the same seed gives the same document", () => {
    expect(sameJson(generateDocument(FIRST_SEED), generateDocument(FIRST_SEED))).toBe(true)
    expect(sameJson(generateDocument(FIRST_SEED), generateDocument(FIRST_SEED + 1))).toBe(false)
  })
})
