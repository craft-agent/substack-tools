import { describe, expect, test } from "bun:test"
import { cookieSecrets, MASK, maskText, MIN_SECRET_LENGTH } from "./mask"

const COOKIES = "substack.sid=s%3Afake-sid-0123456789.abc; substack.lli=fake-lli-fedcba9876543210; n=1; flag=true"

describe("cookieSecrets", () => {
  test("holds the whole text, and of every pair the value as given, decoded and encoded", () => {
    const secrets = cookieSecrets(`  ${COOKIES}\n`)
    expect(secrets).toContain(COOKIES)
    expect(secrets).toContain("s%3Afake-sid-0123456789.abc")
    expect(secrets).toContain("s:fake-sid-0123456789.abc")
    expect(secrets).toContain("fake-lli-fedcba9876543210")
    expect(cookieSecrets("a=x y z w v u t")).toContain("x%20y%20z%20w%20v%20u%20t")
  })

  test("drops what is under eight characters, in any form, and has no duplicates", () => {
    expect(MIN_SECRET_LENGTH).toBe(8)
    const secrets = cookieSecrets(COOKIES)
    expect(secrets).not.toContain("1")
    expect(secrets).not.toContain("true")
    expect(secrets.every((secret) => secret.length >= 8)).toBe(true)
    expect(cookieSecrets("a=abcdefg")).toEqual(["a=abcdefg"])
    expect(cookieSecrets("a=abcdefgh")).toEqual(["a=abcdefgh", "abcdefgh"])
    expect(cookieSecrets("x=abc")).toEqual([])
    expect(new Set(secrets).size).toBe(secrets.length)
  })

  test("is ordered longest first", () => {
    const lengths = cookieSecrets(COOKIES).map((secret) => secret.length)
    expect(lengths).toEqual([...lengths].sort((a, b) => b - a))
    expect(cookieSecrets("a=abcdefgh; b=abcdefghijkl")[0]).toBe("a=abcdefgh; b=abcdefghijkl")
  })

  test("ignores a decoding that fails", () => {
    expect(cookieSecrets("a=%E0%A4%A0%zz")).toContain("%E0%A4%A0%zz")
  })
})

describe("maskText", () => {
  test("masks the raw, decoded and encoded forms, every occurrence", () => {
    const secrets = cookieSecrets("sid=s%3Afake-sid-0123456789")
    const text = "a s%3Afake-sid-0123456789 b s:fake-sid-0123456789 c s%3Afake-sid-0123456789"
    expect(maskText(text, secrets)).toBe(`a ${MASK} b ${MASK} c ${MASK}`)
    expect(maskText("x s:fake-sid-0123456789", cookieSecrets("sid=s:fake-sid-0123456789"))).toBe(`x ${MASK}`)
    expect(maskText("x s%3Afake-sid-0123456789", cookieSecrets("sid=s:fake-sid-0123456789"))).toBe(`x ${MASK}`)
  })

  test("leaves a 7-character value and masks an 8-character one", () => {
    expect(maskText("v abcdefg w abcdefgh", cookieSecrets("a=abcdefg; b=abcdefgh"))).toBe(`v abcdefg w ${MASK}`)
  })

  test("replaces a longer secret before a shorter one inside it", () => {
    const secrets = cookieSecrets("a=abcdefgh; b=abcdefghIJKLMNOP")
    expect(maskText("x abcdefghIJKLMNOP y abcdefgh", secrets)).toBe(`x ${MASK} y ${MASK}`)
  })

  test("reads a secret literally, never as a pattern", () => {
    expect(maskText("a.b*c+d? aXbbbcd?", ["a.b*c+d?"])).toBe(`${MASK} aXbbbcd?`)
    expect(maskText("price $& and $1", ["$& and $1"])).toBe(`price ${MASK}`)
  })

  test("leaves a text without a secret as it is, and ignores an empty secret", () => {
    expect(maskText("nothing here", cookieSecrets(COOKIES))).toBe("nothing here")
    expect(maskText("abc", [""])).toBe("abc")
    expect(maskText("abc", [])).toBe("abc")
  })
})
