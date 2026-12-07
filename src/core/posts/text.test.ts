import { describe, expect, test } from "bun:test"
import { bodyText } from "./text"

/** The most a 1 MB body may take to read, in milliseconds. */
const MEGABYTE_LIMIT_MS = 1000

describe("bodyText", () => {
  test("keeps the line structure of headings, paragraphs and lists, and drops scripts", () => {
    const html =
      '<h2>Head</h2><p>Hello <a href="https://e.example/x">link</a></p><script>bad()</script><ul><li>one</li></ul>'
    expect(bodyText(html)).toEqual({ text: "## Head\n\nHello link\n\n- one", links: ["https://e.example/x"] })
  })

  test("marks every level of heading and each list item", () => {
    expect(bodyText("<h1>A</h1><h3>B</h3><h6>C</h6><ol><li>x</li><li>y</li></ol>").text).toBe(
      "# A\n\n### B\n\n###### C\n\n- x\n- y",
    )
  })

  test("decodes character references", () => {
    expect(bodyText("<p>Tom &amp; Jerry&#8217;s&nbsp;show &lt;live&gt;</p>").text).toBe("Tom & Jerry’s show <live>")
  })

  test("drops script, style, svg, button, form and noscript with everything inside, nested or not", () => {
    const html =
      "<p>a</p><style>p{}</style><svg><g><text>svg text</text></g></svg><noscript><p>no</p></noscript>" +
      "<button>click<svg><path/></svg>more</button><form><div>in form<button>x</button>still</div></form><p>b</p>"
    expect(bodyText(html).text).toBe("a\n\nb")
  })

  test("a subscribe widget leaves no text and its links no trace", () => {
    const html =
      '<p>Before</p><div class="subscription-widget-wrap"><form><a href="https://e.example/s">join</a>' +
      '<input type="email"><button type="submit">Subscribe</button></form></div><p>After</p>'
    expect(bodyText(html)).toEqual({ text: "Before\n\nAfter", links: [] })
  })

  test("writes an image with its alt folded to one line, or without one", () => {
    expect(bodyText('<p>x</p><img src="a.png" alt="A  red\n cat"><img src="b.png" alt=""><img src="c.png">').text).toBe(
      "x\n[image: A red cat][image][image]",
    )
  })

  test("breaks the line at a br, once", () => {
    expect(bodyText("<p>one<br>two<br/>three</p>").text).toBe("one\ntwo\nthree")
  })

  test("keeps the lines of pre content, folding the whitespace inside each", () => {
    expect(bodyText("<p>x</p><pre>let a  =  1\nlet b = 2</pre><p>y</p>").text).toBe("x\n\nlet a = 1\nlet b = 2\n\ny")
  })

  test("reads a raw line break outside pre as a space", () => {
    expect(bodyText("<p>one\ntwo\r\nthree</p>").text).toBe("one two three")
  })

  test("keeps only the text of links, emphasis, code and footnote markers", () => {
    expect(bodyText("<p><em>a</em> <strong>b</strong> <code>c</code><sup>1</sup></p>").text).toBe("a b c1")
  })

  test("puts a space after each table cell, and a row in its own block", () => {
    expect(bodyText("<table><tr><th>a</th><th>b</th></tr><tr><td>c</td><td>d</td></tr></table>").text).toBe(
      "a b\n\nc d",
    )
    expect(bodyText("<table><tr><td>a</td><td>b</td></tr></table>").text).toBe("a b")
  })

  test("leaves no line for a heading or a list item without text", () => {
    expect(bodyText("<h2></h2><p>a</p>").text).toBe("a")
    expect(bodyText("<h1> </h1><h6></h6><p>a</p><h3></h3>").text).toBe("a")
    expect(bodyText("<ul><li></li><li>one</li><li> </li></ul>").text).toBe("- one")
    expect(bodyText("<p>a</p><ul><li></li></ul><p>b</p>").text).toBe("a\n\nb")
  })

  test("keeps a line of real text that starts like a marker", () => {
    expect(bodyText("<h2>Head</h2><ul><li>one</li></ul><p>- dash</p><p>#tag</p>").text).toBe(
      "## Head\n\n- one\n\n- dash\n\n#tag",
    )
  })

  test("never leaves more than one blank line in a row", () => {
    expect(bodyText("<div><div><p>a</p></div></div><hr><hr><p>b</p>").text).toBe("a\n\nb")
  })

  test("returns an empty text for an empty string and for markup without text", () => {
    expect(bodyText("")).toEqual({ text: "", links: [] })
    expect(bodyText("<div><script>x</script></div>")).toEqual({ text: "", links: [] })
  })
})

describe("bodyText links", () => {
  test("keeps each absolute http or https link once, in order, trimmed", () => {
    const html =
      '<a href=" https://e.example/a ">1</a><a href="http://e.example/b">2</a><a href="https://e.example/a">3</a>'
    expect(bodyText(html).links).toEqual(["https://e.example/a", "http://e.example/b"])
  })

  test("drops relative, mailto, javascript, empty and missing links", () => {
    const html =
      '<a href="/p/x">1</a><a href="mailto:a@e.example">2</a><a href="javascript:alert(1)">3</a><a href="">4</a><a>5</a><a href="#top">6</a>'
    expect(bodyText(html).links).toEqual([])
  })

  test("drops a link of more than 2,000 characters and keeps one of exactly 2,000", () => {
    const base = "https://e.example/"
    const exact = base + "a".repeat(2000 - base.length)
    const html = `<a href="${exact}">1</a><a href="${exact}b">2</a>`
    expect(bodyText(html).links).toEqual([exact])
  })

  test("decodes references in a link and skips the links inside dropped elements", () => {
    const html = '<a href="https://e.example/?a=1&amp;b=2">1</a><button><a href="https://e.example/no">2</a></button>'
    expect(bodyText(html).links).toEqual(["https://e.example/?a=1&b=2"])
  })
})

describe("bodyText on broken markup", () => {
  test("reads unclosed tags, stray closers and a body cut in the middle of a tag", () => {
    expect(bodyText("<p>one</div></span><p>two <b>bold<ul><li>item").text).toBe("one\n\ntwo bold\n\n- item")
    expect(bodyText('<p>whole</p><p>cut <a href="https://e.example/x').text).toBe("whole\n\ncut")
    expect(bodyText('<p>cut <img alt="half').text).toBe("cut")
  })

  test("reads a body cut inside a dropped element", () => {
    expect(bodyText("<p>a</p><script>var x = '<p>").text).toBe("a")
    expect(bodyText("<p>a</p><form><button>Sub").text).toBe("a")
  })

  test("reads a megabyte of markup in well under a second", () => {
    const html = '<p>Hello <a href="https://e.example/x">link</a> &amp; <em>more</em></p>'.repeat(15_000)
    expect(html.length).toBeGreaterThan(1_000_000)
    const started = performance.now()
    const { text, links } = bodyText(html)
    expect(performance.now() - started).toBeLessThan(MEGABYTE_LIMIT_MS)
    expect(links).toEqual(["https://e.example/x"])
    expect(text.startsWith("Hello link & more\n\nHello link & more")).toBe(true)
  })
})
