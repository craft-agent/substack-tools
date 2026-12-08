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
