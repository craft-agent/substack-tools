import { describe, expect, test } from "bun:test"
import {
  codeSpan,
  endsWithSpace,
  escapeText,
  formatDestination,
  formatTitle,
  lineStartEscapeIndex,
  longestRun,
  spaceEntity,
  startsWithSpace,
} from "./escape"

/** `line` with a backslash put where `lineStartEscapeIndex` says, or as it is. */
function escapedLine(line: string, afterBreak = false): string {
  const index = lineStartEscapeIndex(line, afterBreak)
  return index === undefined ? line : `${line.slice(0, index)}\\${line.slice(index)}`
}

describe("escapeText anywhere in a line", () => {
  test("each character that is syntax wherever it stands gets a backslash", () => {
    for (const character of ["\\", "`", "*", "[", "]", "<", "~", "^"]) {
      expect(escapeText(`a${character}b`)).toBe(`a\\${character}b`)
    }
  })

  test("what is only syntax at a line's start, or in a pair, is left alone mid-line", () => {
    expect(escapeText("a # b > c - d + e = f | g { h } i ( j ) k : l")).toBe(
      "a # b > c - d + e = f | g { h } i ( j ) k : l",
    )
  })

  test("ordinary prose stays as written", () => {
    for (const prose of ["a.b", "x - y", "(note)", "wait!", "1.5", "50% of $5", 'it\'s "quoted"', "日本語。「重要」"]) {
      expect(escapeText(prose)).toBe(prose)
    }
  })

  test("an underscore is escaped unless it stands between two letters or digits", () => {
    expect(escapeText("a_b")).toBe("a_b")
    expect(escapeText("snake_case_name")).toBe("snake_case_name")
    expect(escapeText("a1_2b")).toBe("a1_2b")
    expect(escapeText("日本_語")).toBe("日本_語")
    expect(escapeText("_a")).toBe("\\_a")
    expect(escapeText("a_")).toBe("a\\_")
    expect(escapeText("a _ b")).toBe("a \\_ b")
    expect(escapeText("a__b")).toBe("a\\_\\_b")
    expect(escapeText("(_a_)")).toBe("(\\_a\\_)")
  })

  test("an ampersand is escaped where a character reference starts, not elsewhere", () => {
    expect(escapeText("&amp;")).toBe("\\&amp;")
    expect(escapeText("&#12; &#x1F; &#X1f;")).toBe("\\&#12; \\&#x1F; \\&#X1f;")
    expect(escapeText("a & b")).toBe("a & b")
    expect(escapeText("&amp no semicolon")).toBe("&amp no semicolon")
    expect(escapeText("AT&amp;T; R&D")).toBe("AT\\&amp;T; R&D")
    expect(escapeText("?a=1&b=2")).toBe("?a=1&b=2")
  })

  test("an exclamation mark is escaped before a bracket only", () => {
    expect(escapeText("![a]")).toBe("\\!\\[a\\]")
    expect(escapeText("!!x")).toBe("!!x")
    expect(escapeText("a!")).toBe("a!")
  })

  test("a dollar sign is left alone: only a line that starts with two is syntax", () => {
    expect(escapeText("$$ x $$")).toBe("$$ x $$")
  })
})

describe("lineStartEscapeIndex", () => {
  test("a heading marker, up to six, followed by a space or the end", () => {
    expect(escapedLine("# h")).toBe("\\# h")
    expect(escapedLine("###### h")).toBe("\\###### h")
    expect(escapedLine("#")).toBe("\\#")
    expect(escapedLine("####### seven")).toBe("####### seven")
    expect(escapedLine("#hash")).toBe("#hash")
  })

  test("a quote marker", () => {
    expect(escapedLine("> q")).toBe("\\> q")
    expect(escapedLine(">q")).toBe("\\>q")
  })

  test("a bullet followed by a space or the end", () => {
    expect(escapedLine("- d")).toBe("\\- d")
    expect(escapedLine("+ p")).toBe("\\+ p")
    expect(escapedLine("-")).toBe("\\-")
    expect(escapedLine("-d")).toBe("-d")
    expect(escapedLine("--d")).toBe("--d")
  })

  test("an ordered marker: the point or parenthesis is escaped", () => {
    expect(escapedLine("1. n")).toBe("1\\. n")
    expect(escapedLine("23) n")).toBe("23\\) n")
    expect(escapedLine("2020.")).toBe("2020\\.")
    expect(escapedLine("1.5")).toBe("1.5")
    expect(escapedLine("1.n")).toBe("1.n")
    expect(escapedLine("1234567890. n")).toBe("1234567890. n")
  })

  test("a thematic break of dashes, a math fence and a container fence", () => {
    expect(escapedLine("---")).toBe("\\---")
    expect(escapedLine("-----  ")).toBe("\\-----  ")
    expect(escapedLine("--")).toBe("--")
    expect(escapedLine("$$")).toBe("\\$$")
    expect(escapedLine("$$ x")).toBe("\\$$ x")
    expect(escapedLine("$5")).toBe("$5")
    expect(escapedLine(":::")).toBe("\\:::")
    expect(escapedLine("::: callout")).toBe("\\::: callout")
    expect(escapedLine("::")).toBe("::")
  })

  test("after a hard break, a line of dashes or equals signs would underline the line above", () => {
    expect(escapedLine("--", true)).toBe("\\--")
    expect(escapedLine("===", true)).toBe("\\===")
    expect(escapedLine("= =", true)).toBe("= =")
    expect(escapedLine("===")).toBe("===")
    expect(escapedLine("== x", true)).toBe("== x")
  })

  test("prose is not touched", () => {
    for (const line of ["Plain words", "a # b", "日本語", "1", "(1. x)", "x: y", "[a](b)"]) {
      expect(lineStartEscapeIndex(line, true)).toBeUndefined()
    }
  })
})

describe("spaces at the edge of a line", () => {
  test("a leading or trailing space or tab is found, and has an entity", () => {
    expect(startsWithSpace(" a")).toBe(true)
    expect(startsWithSpace("\ta")).toBe(true)
    expect(startsWithSpace("a ")).toBe(false)
    expect(endsWithSpace("a\t")).toBe(true)
    expect(endsWithSpace(" a")).toBe(false)
    expect(spaceEntity(" ")).toBe("&#32;")
    expect(spaceEntity("\t")).toBe("&#9;")
  })
})

describe("destinations and titles", () => {
  test("a destination is bare when it needs nothing", () => {
    for (const destination of ["https://example.com/a?b=1&c=2#d", "a(b)c", "", "/tmp/a.png", "a(b(c))"]) {
      expect(formatDestination(destination)).toBe(destination)
    }
  })

  test("a space, an angle bracket, a backslash, a control character or an unbalanced parenthesis needs angle brackets", () => {
    expect(formatDestination("a b")).toBe("<a b>")
    expect(formatDestination("a(b")).toBe("<a(b>")
    expect(formatDestination("a)b")).toBe("<a)b>")
    expect(formatDestination("a\tb")).toBe("<a\tb>")
    expect(formatDestination("a<b")).toBe("<a\\<b>")
    expect(formatDestination("a>b")).toBe("<a\\>b>")
    expect(formatDestination("a\\b")).toBe("<a\\\\b>")
  })

  test("a character reference in a destination is escaped, in angle brackets", () => {
    expect(formatDestination("a&amp;b")).toBe("<a\\&amp;b>")
  })

  test("a line break cannot be written", () => {
    expect(formatDestination("a\nb")).toBeUndefined()
    expect(formatDestination("a\rb")).toBeUndefined()
  })

  test("a title is quoted, with a quote, a backslash and a reference escaped", () => {
    expect(formatTitle("A caption.")).toBe('"A caption."')
    expect(formatTitle('say "hi"')).toBe('"say \\"hi\\""')
    expect(formatTitle("a\\b")).toBe('"a\\\\b"')
    expect(formatTitle("&amp; &")).toBe('"\\&amp; &"')
  })
})

describe("code spans", () => {
  test("the fence is one longer than the longest run inside", () => {
    expect(longestRun("a``b`c", "`")).toBe(2)
    expect(longestRun("abc", "`")).toBe(0)
    expect(codeSpan("a")).toBe("`a`")
    expect(codeSpan("a`b")).toBe("``a`b``")
    expect(codeSpan("a``b")).toBe("```a``b```")
  })

  test("a space pads the code that starts or ends with a backtick or a space", () => {
    expect(codeSpan("`a")).toBe("`` `a ``")
    expect(codeSpan("a`")).toBe("`` a` ``")
    expect(codeSpan(" a")).toBe("`  a `")
    expect(codeSpan("a ")).toBe("` a  `")
  })

  test("code of spaces only is not padded, since a reader would not strip it", () => {
    expect(codeSpan("  ")).toBe("`  `")
  })
})
