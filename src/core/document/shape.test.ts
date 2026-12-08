import { describe, expect, test } from "bun:test"
import { aligned, doc, em, h, image, latex, link, p, strong, text, ul, li } from "./builders.testing"
import { awkward, kept, lists, media, prose } from "./fixtures.testing"
import { EDITOR_SHAPE, SAID_BY_MARK, SAID_BY_NODE, restOf, sharedAttributes } from "./shape"

describe("restOf", () => {
  test("is null for a node or a mark with no attrs", () => {
    expect(restOf("node", { type: "bullet_list" })).toBeNull()
    expect(restOf("node", { type: "paragraph", attrs: undefined })).toBeNull()
    expect(restOf("mark", { type: "strong" })).toBeNull()
  })

  test("leaves out the names the Markdown says", () => {
    expect(restOf("node", { type: "heading", attrs: { level: 2, textAlign: null } })).toEqual({ textAlign: null })
    expect(restOf("node", { type: "ordered_list", attrs: { start: 3, order: 3, type: null } })).toEqual({ type: null })
    expect(restOf("mark", link("https://example.com"))).toEqual(EDITOR_SHAPE.marks.link)
  })

  test("is an empty object when everything is said", () => {
    expect(restOf("node", { type: "footnote", attrs: { number: 1 } })).toEqual({})
  })

  test("keeps every attribute of a type the tables do not know", () => {
    expect(restOf("node", { type: "button", attrs: { url: "u", text: "t" } })).toEqual({ url: "u", text: "t" })
    expect(restOf("mark", { type: "highlight", attrs: { color: "c" } })).toEqual({ color: "c" })
    expect(restOf("node", { type: "constructor", attrs: { a: 1 } })).toEqual({ a: 1 })
  })

  test("returns a new object, not the attrs it was given", () => {
    const attrs = { textAlign: null }
    const rest = restOf("node", { type: "paragraph", attrs })
    expect(rest).not.toBe(attrs)
  })

  test("reads a mark's table apart from a node's", () => {
    expect(restOf("node", { type: "link", attrs: { href: "h" } })).toEqual({ href: "h" })
    expect(restOf("mark", { type: "link", attrs: { href: "h" } })).toEqual({})
  })
})

describe("sharedAttributes of the fixtures", () => {
  test("has an entry for every type of both tables", () => {
    for (const fixture of [prose, lists, media, kept, awkward, doc()]) {
      const shape = sharedAttributes(fixture)
      expect(Object.keys(shape.nodes).sort()).toEqual(Object.keys(SAID_BY_NODE).sort())
      expect(Object.keys(shape.marks).sort()).toEqual(Object.keys(SAID_BY_MARK).sort())
    }
  })

  test("is the editor's shape for an empty document", () => {
    expect(sharedAttributes(doc())).toEqual(EDITOR_SHAPE)
  })

  test("prose gives the editor's shape for what it holds", () => {
    const shape = sharedAttributes(prose)
    expect(shape.nodes.paragraph).toEqual({ textAlign: null })
    expect(shape.nodes.heading).toEqual({ textAlign: null })
    expect(shape.nodes.hard_break).toBeNull()
    expect(shape.nodes.text).toBeNull()
    expect(shape.marks).toEqual(EDITOR_SHAPE.marks)
  })

  test("lists give the editor's shape, an ordered list sharing only its type", () => {
    const shape = sharedAttributes(lists)
    expect(shape.nodes.ordered_list).toEqual({ type: null })
    expect(shape.nodes.paragraph).toEqual({ textAlign: null })
    expect(shape.nodes.code_block).toEqual({})
    expect(shape.nodes.bullet_list).toBeNull()
    expect(shape.nodes.list_item).toBeNull()
    expect(shape.nodes.blockquote).toBeNull()
    expect(shape.nodes.horizontal_rule).toBeNull()
  })

  test("media takes nothing from its images: a new image gets the editor's attributes", () => {
    const shape = sharedAttributes(media)
    expect(shape.nodes.image2).toEqual(EDITOR_SHAPE.nodes.image2)
    expect(shape.nodes.latex_block).toEqual({})
    expect(shape.nodes.footnote).toEqual({})
    expect(shape.nodes.footnoteAnchor).toEqual({})
    expect(shape.nodes.pullquote).toEqual({ align: null, color: null })
    expect(shape.nodes.captionedImage).toBeNull()
    expect(shape.nodes.caption).toBeNull()
    expect(shape.nodes.calloutBlock).toBeNull()
  })

  test("a type the document lacks takes the editor's entry", () => {
    const shape = sharedAttributes(media)
    expect(shape.nodes.heading).toEqual(EDITOR_SHAPE.nodes.heading)
    expect(shape.nodes.ordered_list).toEqual(EDITOR_SHAPE.nodes.ordered_list)
    expect(shape.marks.link).toEqual(EDITOR_SHAPE.marks.link)
  })
})

describe("sharedAttributes by majority", () => {
  test("two of three centred paragraphs share the alignment", () => {
    const shape = sharedAttributes(doc(aligned("center", text("a")), aligned("center", text("b")), p(text("c"))))
    expect(shape.nodes.paragraph).toEqual({ textAlign: "center" })
  })

  test("a one-to-one tie leaves the name out", () => {
    const shape = sharedAttributes(doc(aligned("center", text("a")), p(text("b"))))
    expect(shape.nodes.paragraph).toEqual({})
  })

  test("a type whose nodes mostly lack attrs shares null", () => {
    const bare = { type: "paragraph" }
    expect(sharedAttributes(doc(bare, bare, p())).nodes.paragraph).toBeNull()
    expect(sharedAttributes(doc(bare, p())).nodes.paragraph).toEqual({})
  })

  test("an attribute new to every paragraph is shared, keys sorted", () => {
    const novel = { type: "paragraph", attrs: { textAlign: null, indent: 2 } }
    const shape = sharedAttributes(doc(novel, { ...novel }, { ...novel }))
    expect(Object.entries(shape.nodes.paragraph ?? {})).toEqual([
      ["indent", 2],
      ["textAlign", null],
    ])
  })

  test("values are compared whatever the key order", () => {
    const one = { type: "paragraph", attrs: { style: { a: 1, b: 2 } } }
    const two = { type: "paragraph", attrs: { style: { b: 2, a: 1 } } }
    expect(sharedAttributes(doc(one, two)).nodes.paragraph).toEqual({ style: { a: 1, b: 2 } })
  })

  test("a latex block's id is never shared, even when every block has the same", () => {
    const shape = sharedAttributes(doc(latex("a", "same"), latex("b", "same"), latex("c", "same")))
    expect(shape.nodes.latex_block).toEqual({})
  })

  test("an image shares nothing, however alike the images are", () => {
    const one = image({ src: "https://example.com/a.png", alt: null, width: 7, height: 7 })
    expect(sharedAttributes(doc(one, one)).nodes.image2).toEqual(EDITOR_SHAPE.nodes.image2)
  })

  test("marks are counted over every text, a heading's alignment apart from a paragraph's", () => {
    const shape = sharedAttributes(
      doc(
        h(1, text("a", link("https://example.com/1"))),
        p(text("b", link("https://example.com/2"), strong()), text("c", em())),
        ul(li(p(text("d")))),
      ),
    )
    expect(shape.marks.link).toEqual(EDITOR_SHAPE.marks.link)
    expect(shape.marks.strong).toBeNull()
    expect(shape.nodes.heading).toEqual({ textAlign: null })
  })

  test("a link mark's own class is shared when most links hold it", () => {
    const styled = (href: string) => ({ type: "link", attrs: { href, target: "_blank", rel: "r", class: "x" } })
    const shape = sharedAttributes(
      doc(p({ type: "text", text: "a", marks: [styled("a")] }, { type: "text", text: "b", marks: [styled("b")] })),
    )
    expect(shape.marks.link).toEqual({ class: "x", rel: "r", target: "_blank" })
  })

  test("gives equal results when called twice on the same input", () => {
    expect(sharedAttributes(kept)).toEqual(sharedAttributes(kept))
  })
})
