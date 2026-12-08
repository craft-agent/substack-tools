import { kept, media } from "./fixtures.testing"
import { attrsMarker, nodeMarker } from "./marker"
import type { DocNode } from "./node"
import { restOf } from "./shape"

/**
 * The Markdown of the `prose` fixture, written by hand. No marker is needed to
 * say it; one line takes tags, since a subscript or a superscript holds text
 * and a delimiter cannot touch one.
 */
export const PROSE_MARKDOWN = `# A made-up title

## Second level

### Third level 見出し

Plain words in a plain line.

**bold**

*italic*

\`inline code\`

~~struck out~~

~lowered~

^raised^

[a link](https://example.com/one)

***both*** then [**linked bold**](https://example.com/two)

[***all three***](https://example.com/three)

**\`bold code\`** and ~~\`old code\`~~

<strong>~H~</strong>2O and x<em>^2^</em>

Visit [one](https://example.com/a) or [two](https://example.com/b)

first line\\
second line\\
third line

これは日本語の文章です。強調はありません。
`

/** The Markdown of the `lists` fixture, written by hand. The second ordered list closes with `)`, or it would be part of the first. */
export const LISTS_MARKDOWN = `- one
  - nested one
  - nested two
- two

1. first
   1. inner first
   2. inner second
2. second

3) third
4) fourth

- an item

  with two paragraphs

> A quoted line.
>
> Another quoted line.

> Quoted list:
>
> - in the quote
> - still in the quote

---

\`\`\`typescript
const a = 1

function f() {
  return a
}
\`\`\`

\`\`\`\`
before
\`\`\`
after
\`\`\`\`
`

/**
 * The Markdown `documentToMarkdown` writes for the `prose` fixture, which is
 * `PROSE_MARKDOWN` itself: one constant, so what is read and what is written
 * cannot drift apart.
 *
 * Below, the expected Markdown of every fixture. The library (python-substack)
 * wrote the same fixtures once, with the editor's own attributes taken out;
 * what this writes differently, on purpose:
 * - the markers are `substack-node:v1` and `substack-attrs:v1`, and an image's attributes are one attributes marker;
 * - an escape only where a reader would see syntax, not before every `.`, `-`, `(` and `!`;
 * - a tag where a delimiter does not read back: `<strong>「重要」</strong>`, `<strong>bold </strong>`, `<em>^2^</em>`;
 * - `<strong>~H~</strong>`, not `~**H**~`: subscript text is not parsed further, and a link is outermost;
 * - a hard break is a backslash and a line break, not a marker;
 * - a list is indented by its marker's width, and tight when its items are one paragraph and a nested list;
 * - a list right after a list of its kind has the other marker character, so the two stay apart;
 * - an empty paragraph is a marker, not nothing, and so is a paragraph whose text has an unknown mark.
 */
export const PROSE_EXPECTED = PROSE_MARKDOWN

/** The Markdown `documentToMarkdown` writes for the `lists` fixture, which is `LISTS_MARKDOWN` itself. */
export const LISTS_EXPECTED = LISTS_MARKDOWN

/** The node at the `path` of child indexes under `node`. */
function nodeAt(node: DocNode, ...path: number[]): DocNode {
  return path.reduce((current, index) => current.content![index]!, node)
}

/** The attributes of the image of the captioned image `node` that its Markdown does not say, as its marker carries them. */
function imageMarker(node: DocNode): string {
  return attrsMarker({ ...restOf("node", nodeAt(node, 0))! })
}

/**
 * The Markdown `documentToMarkdown` writes for the `media` fixture. Besides the
 * differences above, the equation's `id` is carried in an attributes marker,
 * which the library had no place for. Nothing is carried whole.
 */
export const MEDIA_EXPECTED = `![A made-up picture](https://example.com/images/one.png "A plain caption.")
${imageMarker(nodeAt(media, 0))}

[![](https://example.com/images/two.png)](https://example.com/where)
${imageMarker(nodeAt(media, 1))}

A claim[^1] with a note.

$$
e^{i\\pi} + 1 = 0
$$
${attrsMarker({ id: "made-up-id-1" })}

::: pullquote
A line worth pulling out.
:::

::: callout
A callout with a note inside.
:::

[^1]: The first paragraph of the note.

    The second paragraph.
`

/**
 * The Markdown `documentToMarkdown` writes for the `kept` fixture: nine nodes
 * carried whole. The right-aligned heading is the only heading of the
 * document, so its alignment is what headings share there and needs no marker.
 */
export const KEPT_EXPECTED = `${[0, 1, 2, 3, 4, 5, 6, 7, 8].map((index) => nodeMarker(nodeAt(kept, index))).join("\n\n")}

A centred paragraph.
${attrsMarker({ textAlign: "center" })}

## A right-aligned heading
`

/** The Markdown `documentToMarkdown` writes for the `awkward` fixture; the library's delimiters here (`**「重要」**`, `**bold **`) do not read back. */
export const AWKWARD_EXPECTED = `これは<strong>「重要」</strong>です。

<strong>Finished.</strong>Next sentence.

<strong>bold </strong>[then a link](https://example.com/after)

- first list

* second list, right after

\\# not a heading

1\\. not a list

\\- not a bullet

\\> not a quote

stars \\* and \\_ underscores \\[brackets\\] \\\`ticks\\\` \\\\ slash \\< angle $$ dollars

\\<!-- substack-node:v1 e30 -->
`
