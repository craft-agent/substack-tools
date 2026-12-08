import { describe, expect, test } from "bun:test"
import { codeBlock, doc, h, hr, li, ol, p, quote, text, ul } from "./builders.testing"
import { nodeMarker } from "./marker"
import type { DocNode } from "./node"
import { markdownOf, roundTrips } from "./to-markdown.testing"

/** Checks `blocks` are written as `markdown` and read back as they were. */
function expectWritten(blocks: DocNode[], markdown: string): void {
  expect(markdownOf(...blocks)).toBe(markdown)
  expect(roundTrips(doc(...blocks))).toBe(true)
}

/** An item of one paragraph. */
const item = (words: string, ...more: DocNode[]): DocNode => li(p(text(words)), ...more)

describe("documentToMarkdown lists", () => {
  test("a bullet list is `- ` items, a tight one with no blank line", () => {
    expectWritten([ul(item("a"), item("b"))], "- a\n- b\n")
  })

  test("an ordered list counts up from its start", () => {
    expectWritten([ol(1, item("a"), item("b"))], "1. a\n2. b\n")
    expectWritten([ol(3, item("a"), item("b"))], "3. a\n4. b\n")
    expectWritten([ol(9, item("a"), item("b"), item("c"))], "9. a\n10. b\n11. c\n")
  })

  test("continuation lines are indented by the width of the item's marker", () => {
    expectWritten([ul(item("a", ul(item("b"))))], "- a\n  - b\n")
    expectWritten([ol(1, item("a", ol(1, item("b"))))], "1. a\n   1. b\n")
    expectWritten([ol(9, item("a", ol(1, item("b"))), item("c", ol(1, item("d"))))], "9. a\n   1. b\n10. c\n    1. d\n")
  })

  test("a list is tight only when every item is one paragraph and perhaps one nested list", () => {
    expectWritten([ul(item("a", ul(item("b"))), item("c"))], "- a\n  - b\n- c\n")
    expectWritten([ul(item("a"), li(p(text("b")), p(text("c"))))], "- a\n\n- b\n\n  c\n")
    expectWritten([ul(item("a", ul(item("b")), ul(item("c"))))], "- a\n\n  - b\n\n  * c\n")
    expectWritten([ul(li(h(2, text("a"))))], "- ## a\n")
  })

  test("an item with two paragraphs", () => {
    expectWritten([ul(li(p(text("an item")), p(text("with two paragraphs"))))], "- an item\n\n  with two paragraphs\n")
  })

  test("a nested ordered list that does not count from 1 cannot follow its paragraph without a blank line", () => {
    expectWritten([ul(item("a", ol(3, item("b"))))], "- a\n\n  3. b\n")
  })

  test("a list that follows a list of its kind has the other marker, and the next one goes back", () => {
    expectWritten([ul(item("a")), ul(item("b")), ul(item("c"))], "- a\n\n* b\n\n- c\n")
    expectWritten([ol(1, item("a")), ol(1, item("b")), ol(1, item("c"))], "1. a\n\n1) b\n\n1. c\n")
  })

  test("a list of another kind, or a block between, keeps the first marker", () => {
    expectWritten([ul(item("a")), ol(1, item("b")), ul(item("c"))], "- a\n\n1. b\n\n- c\n")
    expectWritten([ul(item("a")), p(text("x")), ul(item("b"))], "- a\n\nx\n\n- b\n")
  })

  test("lists nested in items are marked by the same rule", () => {
    expectWritten([ul(li(p(text("a")), ul(item("b")), ul(item("c"))))], "- a\n\n  - b\n\n  * c\n")
  })

  test("a list in a blockquote, and a blockquote with a list of its own", () => {
    expectWritten(
      [quote(p(text("Quoted list:")), ul(item("in"), item("still")))],
      "> Quoted list:\n>\n> - in\n> - still\n",
    )
  })

  test("a code block in an item is indented, and its empty lines are left empty", () => {
    expectWritten([ul(li(p(text("a")), codeBlock("ts", "x\n\ny")))], "- a\n\n  ```ts\n  x\n\n  y\n  ```\n")
  })

  test("an item that starts with a rule would read as a rule, so its list is a node marker", () => {
    const list = ul(li(hr()))
    expectWritten([list], `${nodeMarker(list)}\n`)
  })

  test("a list with no item, an item with nothing in it and an ordered list that does not count are node markers", () => {
    const none = { type: "bullet_list" }
    const empty = ul({ type: "list_item" })
    const uneven = { ...ol(1, item("a")), attrs: { start: 1, order: 2, type: null } }
    const zero = ol(0, item("a"))
    for (const node of [none, empty, uneven, zero]) expectWritten([node], `${nodeMarker(node)}\n`)
  })

  test("a list with an item whose attributes are not the others' is a node marker, since no marker can follow an item", () => {
    const list = ul(item("a"), { ...item("b"), attrs: { custom: 1 } })
    expectWritten([list], `${nodeMarker(list)}\n`)
  })

  test("a list whose items all share attributes is written, and read back with them", () => {
    const list = ul({ ...item("a"), attrs: { custom: 1 } }, { ...item("b"), attrs: { custom: 1 } })
    expectWritten([list], "- a\n- b\n")
  })
})
