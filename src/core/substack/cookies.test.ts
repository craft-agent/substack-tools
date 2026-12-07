import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { isToolError, type ToolError } from "../errors"
import { cookiesFrom, cookieVariable, hasSessionCookie, parseCookies, SESSION_COOKIE } from "./cookies"

const SID = "fake-sid-0123456789abcdef"
const LLI = "fake-lli-fedcba9876543210"
const COOKIES = `substack.sid=${SID}; substack.lli=${LLI}`

function failureOf(run: () => unknown): ToolError {
  try {
    run()
  } catch (error) {
    if (isToolError(error)) return error
    throw error
  }
  throw new Error("expected a ToolError")
}

describe("cookieVariable", () => {
  test("is the prefix, COOKIES and the upper-cased label", () => {
    expect(cookieVariable("SUBSTACK_TOOLS", "default")).toBe("SUBSTACK_TOOLS_COOKIES_DEFAULT")
    expect(cookieVariable("SUBSTACK_TOOLS", "my_acct2")).toBe("SUBSTACK_TOOLS_COOKIES_MY_ACCT2")
    expect(cookieVariable("P", "a1_b2")).toBe("P_COOKIES_A1_B2")
  })
})

describe("parseCookies", () => {
  test("keeps the order, and names keep their case", () => {
    expect([...parseCookies("b=2; A=1; c=3")]).toEqual([
      ["b", "2"],
      ["A", "1"],
      ["c", "3"],
    ])
  })

  test("a later pair of the same name replaces the earlier", () => {
    expect(parseCookies("a=1; b=2; a=3").get("a")).toBe("3")
    expect(parseCookies("a=1; a=").get("a")).toBe("1")
  })

  test("drops one pair of double quotes round a value", () => {
    expect(parseCookies('a="x y"; b=""z""; c=""').get("a")).toBe("x y")
    expect(parseCookies('b=""z""').get("b")).toBe('"z"')
    expect(parseCookies('c=""').has("c")).toBe(false)
    expect(parseCookies('d="').get("d")).toBe('"')
  })

  test("skips a piece without `=`, with an empty name or an empty value", () => {
    expect([...parseCookies("flag; =v; n=; m=  ; ok=1;;")]).toEqual([["ok", "1"]])
  })

  test("trims names and values, and splits at the first `=` only", () => {
    expect([...parseCookies("  a  =  b=c==  ;\n d = e ")]).toEqual([
      ["a", "b=c=="],
      ["d", "e"],
    ])
  })

  test("is empty for an empty text", () => {
    expect(parseCookies("").size).toBe(0)
  })
})

describe("hasSessionCookie", () => {
  test("needs substack.sid with a value, and the exact name", () => {
    expect(hasSessionCookie(COOKIES)).toBe(true)
    expect(hasSessionCookie(`x=1;${SESSION_COOKIE}="${SID}"`)).toBe(true)
    expect(hasSessionCookie(`substack.lli=${LLI}`)).toBe(false)
    expect(hasSessionCookie("substack.sid=")).toBe(false)
    expect(hasSessionCookie(`Substack.sid=${SID}`)).toBe(false)
    expect(hasSessionCookie("")).toBe(false)
  })
})

describe("cookiesFrom", () => {
  test("sends every pair given, and records the source", () => {
    const cookies = cookiesFrom(`  other=1 ; ${COOKIES}; other=2\n`, "file")
    expect(cookies.source).toBe("file")
    expect(cookies.header).toBe(`other=2; substack.sid=${SID}; substack.lli=${LLI}`)
    expect(cookiesFrom(COOKIES, "variable").source).toBe("variable")
  })

  test("the fingerprint is 12 hex digits of the SHA-256 of the session value as given", () => {
    const expected = createHash("sha256").update(SID, "utf8").digest("hex").slice(0, 12)
    expect(cookiesFrom(COOKIES, "file").fingerprint).toBe(expected)
    expect(cookiesFrom(`substack.lli=${LLI}; substack.sid="${SID}"`, "file").fingerprint).toBe(expected)
    const encoded = "s%3Afake-0123456789.abc"
    expect(cookiesFrom(`substack.sid=${encoded}`, "file").fingerprint).toBe(
      createHash("sha256").update(encoded, "utf8").digest("hex").slice(0, 12),
    )
  })

  test("holds what to mask", () => {
    const { secrets } = cookiesFrom(COOKIES, "file")
    expect(secrets).toContain(SID)
    expect(secrets).toContain(LLI)
    expect(secrets).toContain(COOKIES)
  })

  test("is unauthenticated without substack.sid, saying why and never holding a value", () => {
    for (const source of ["variable", "file"] as const) {
      for (const text of ["", `substack.lli=${LLI}`, `substack.sid=; substack.lli=${LLI}`]) {
        const error = failureOf(() => cookiesFrom(text, source))
        expect(error.code).toBe("unauthenticated")
        expect(error.details).toEqual({ reason: "invalid", source })
        expect(error.message).toBe("The cookie text does not hold substack.sid.")
      }
    }
  })
})
