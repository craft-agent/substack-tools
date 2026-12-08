import { describe, expect, test } from "bun:test"
import { doc, h, text } from "./builders.testing"
import { lists, prose } from "./fixtures.testing"
import { LISTS_MARKDOWN, PROSE_MARKDOWN } from "./fixtures.markdown.testing"
import { markdownToDocument } from "./from-markdown"
import { blocksOf, convert } from "./from-markdown.testing"
import type { DocNode } from "./node"

/** A paragraph of `inline` that carries `attrs`, or none. */
const paragraphWith = (attrs: Record<string, unknown> | undefined, ...inline: DocNode[]): DocNode => ({
  type: "paragraph",
  ...(attrs === undefined ? {} : { attrs }),
  content: inline,
})

/** A text linked to `href`, the link carrying `attrs` besides. */
const linked = (value: string, href: string, attrs: Record<string, unknown>): DocNode => ({
  type: "text",
  text: value,
  marks: [{ type: "link", attrs: { href, ...attrs } }],
})

describe("markdownToDocument like", () => {
  const like = doc(
    paragraphWith({ textAlign: null, indent: 0 }, linked("a", "https://example.com/a", {})),
    paragraphWith({ textAlign: null, indent: 0 }, text("b")),
  )

  test("a built node gets the attributes the nodes of its type share there", () => {
    const result = blocksOf("one [two](u)", { like })
    expect(result).toEqual([paragraphWith({ textAlign: null, indent: 0 }, text("one "), linked("two", "u", {}))])
  })

  test("without like, the editor's shape is used", () => {
    expect(blocksOf("one [two](u)")).toEqual([
      paragraphWith(
        { textAlign: null },
        text("one "),
        linked("two", "u", { target: "_blank", rel: "noopener noreferrer nofollow", class: null }),
      ),
    ])
  })

  test("a type absent from like falls back to the editor's", () => {
    expect(blocksOf("# T", { like })).toEqual([h(1, text("T"))])
  })

  test("a type whose nodes carry no attributes there is built with none", () => {
    const bare = doc(paragraphWith(undefined, text("x")), paragraphWith(undefined, text("y")))
    expect(blocksOf("a", { like: bare })).toEqual([paragraphWith(undefined, text("a"))])
  })

  test("what the Markdown says wins over what the shape shares", () => {
    const shared = doc({ type: "heading", attrs: { level: 4, textAlign: "left" }, content: [text("x")] })
    expect(blocksOf("## T", { like: shared })).toEqual([
      { type: "heading", attrs: { level: 2, textAlign: "left" }, content: [text("T")] },
    ])
  })

  test("like is not changed", () => {
    const before = structuredClone(like)
    convert("one [two](u)\n\n# T\n\n- a", { like })
    expect(like).toEqual(before)
  })
})

describe("markdownToDocument purity and fixtures", () => {
  test("the same Markdown gives equal results, each its own", () => {
    const markdown = `${PROSE_MARKDOWN}\n![a](/tmp/a.png)\n\nx[^1]\n\n[^1]: n\n`
    const first = markdownToDocument(markdown)
    const second = markdownToDocument(markdown)
    expect(second).toEqual(first)
    expect(second.document).not.toBe(first.document)
  })

  // The `prose` fixture lists the marks of its "H" as subscript, strong, which is not the editor's order.
  test("the prose fixture's Markdown gives the prose fixture", () => {
    expect(convert(PROSE_MARKDOWN).document).toEqual(prose)
    expect(convert(PROSE_MARKDOWN).unconverted).toEqual([])
  })

  test("the lists fixture's Markdown gives the lists fixture", () => {
    expect(convert(LISTS_MARKDOWN).document).toEqual(lists)
    expect(convert(LISTS_MARKDOWN).unconverted).toEqual([])
  })

  test("a document like the fixture builds the same as the editor's shape", () => {
    expect(convert(PROSE_MARKDOWN, { like: prose }).document).toEqual(prose)
    expect(convert(LISTS_MARKDOWN, { like: lists }).document).toEqual(lists)
  })
})
