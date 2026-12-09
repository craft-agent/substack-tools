import { describe, expect, test } from "bun:test"
import type { DocNode } from "../document/node"
import { linkedAddresses, noteDocument } from "./document"

const text = (value: string): DocNode => ({ type: "text", text: value })
const link = (href: string): DocNode => ({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] })
const paragraph = (...content: DocNode[]): DocNode => ({ type: "paragraph", content })
const note = (...content: DocNode[]): DocNode => ({ type: "doc", attrs: { schemaVersion: "v1" }, content })

describe("the paragraphs of a Note", () => {
  test("one line is one paragraph of one text, in a document of version v1", () => {
    expect(noteDocument("Hello world")).toEqual(note(paragraph(text("Hello world"))))
  })

  test("each line is a paragraph", () => {
    expect(noteDocument("one\ntwo\nthree")).toEqual(
      note(paragraph(text("one")), paragraph(text("two")), paragraph(text("three"))),
    )
  })

  test("blank lines and white space at both ends are dropped", () => {
    expect(noteDocument(" \n\n  one \n\n \t \ntwo \n\n ")).toEqual(
      note(paragraph(text("one ")), paragraph(text("two"))),
    )
  })

  test("white space inside a line is kept, a middle line's own included", () => {
    expect(noteDocument("a  b\tc\n  two  \nlast")).toEqual(
      note(paragraph(text("a  b\tc")), paragraph(text("  two  ")), paragraph(text("last"))),
    )
  })

  test.each([
    ["\\n", "\n"],
    ["\\r\\n", "\r\n"],
    ["\\r", "\r"],
    ["\\v", "\v"],
    ["\\f", "\f"],
    ["\\x1c", "\x1c"],
    ["\\x1d", "\x1d"],
    ["\\x1e", "\x1e"],
    ["\\x85", "\x85"],
    ["U+2028", String.fromCharCode(0x2028)],
    ["U+2029", String.fromCharCode(0x2029)],
  ])("a line ends at %s, as Python's splitlines ends one", (_name, separator) => {
    expect(noteDocument(`one${separator}two`)).toEqual(note(paragraph(text("one")), paragraph(text("two"))))
  })

  test("\\r\\n is one break, not two", () => {
    expect(noteDocument("one\r\ntwo").content).toHaveLength(2)
  })

  test("a text with nothing in it has no paragraph", () => {
    expect(noteDocument("")).toEqual(note())
    expect(noteDocument(" \n\t\n ")).toEqual(note())
  })
})

describe("the addresses of a Note", () => {
  test("an address alone is one linked text", () => {
    expect(noteDocument("https://example.com/a?b=1")).toEqual(note(paragraph(link("https://example.com/a?b=1"))))
  })

  test("an address in the middle splits the text around it, with no empty text", () => {
    expect(noteDocument("see http://example.com/x now")).toEqual(
      note(paragraph(text("see "), link("http://example.com/x"), text(" now"))),
    )
  })

  test("an address before a full stop, a comma or a mark leaves the punctuation out of the link", () => {
    expect(noteDocument("go to https://example.com.")).toEqual(
      note(paragraph(text("go to "), link("https://example.com"), text("."))),
    )
    expect(noteDocument("https://example.com/a?!, and https://example.org:")).toEqual(
      note(paragraph(link("https://example.com/a"), text("?!, and "), link("https://example.org"), text(":"))),
    )
  })

  test("two addresses in a line are two links", () => {
    expect(noteDocument("https://a.example/x https://b.example/y")).toEqual(
      note(paragraph(link("https://a.example/x"), text(" "), link("https://b.example/y"))),
    )
  })

  test("an address in brackets or quotes leaves them out of the link", () => {
    expect(noteDocument("(https://example.com/x) \"https://example.org\" 'https://example.net'")).toEqual(
      note(
        paragraph(
          text("("),
          link("https://example.com/x"),
          text(') "'),
          link("https://example.org"),
          text("\" '"),
          link("https://example.net"),
          text("'"),
        ),
      ),
    )
  })

  test("an address on each line belongs to its own paragraph", () => {
    expect(noteDocument("one https://a.example/x\ntwo https://b.example/y")).toEqual(
      note(paragraph(text("one "), link("https://a.example/x")), paragraph(text("two "), link("https://b.example/y"))),
    )
  })

  test("what is not a bare http or https address is plain text", () => {
    for (const line of [
      "ftp://example.com/x",
      "example.com/x",
      "www.example.com",
      "https://",
      "mailto:a@example.com",
    ]) {
      expect(noteDocument(line)).toEqual(note(paragraph(text(line))))
    }
  })
})

describe("Markdown in a Note", () => {
  test("is posted as written: nothing but a bare address is marked", () => {
    expect(noteDocument("**bold** _it_ `code` # heading")).toEqual(
      note(paragraph(text("**bold** _it_ `code` # heading"))),
    )
    expect(noteDocument("- one\n- two\n> quoted")).toEqual(
      note(paragraph(text("- one")), paragraph(text("- two")), paragraph(text("> quoted"))),
    )
  })

  test("a Markdown link is not read: its address alone is linked, with its brackets left as text", () => {
    expect(noteDocument("[a post](https://example.com/p)")).toEqual(
      note(paragraph(text("[a post]("), link("https://example.com/p"), text(")"))),
    )
  })

  test("text that looks like a tag or an entity stays text", () => {
    expect(noteDocument("<b>a</b> &amp; b")).toEqual(note(paragraph(text("<b>a</b> &amp; b"))))
  })
})

describe("linkedAddresses", () => {
  test("counts the linked addresses of a document, none for plain text", () => {
    expect(linkedAddresses(noteDocument("plain"))).toBe(0)
    expect(linkedAddresses(noteDocument("https://a.example/x and https://b.example/y\nhttps://c.example/z"))).toBe(3)
    expect(linkedAddresses(noteDocument(""))).toBe(0)
  })
})
