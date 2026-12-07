import { describe, expect, test } from "bun:test"
import { isSubstackHost, normalizeHost, publicNameProblem } from "./hosts"

describe("normalizeHost", () => {
  test.each([
    ["Example.COM", "example.com"],
    ["example.com.", "example.com"],
    ["example.com...", "example.com"],
    ["WWW.Example.com", "www.example.com"],
    ["", ""],
  ])("%p -> %p", (host, expected) => {
    expect(normalizeHost(host)).toBe(expected)
  })
})

describe("isSubstackHost", () => {
  test.each(["substack.com", "a.substack.com", "a.b.substack.com", "SUBSTACK.COM.", "Writer.Substack.Com"])(
    "%p is Substack",
    (host) => {
      expect(isSubstackHost(host)).toBe(true)
    },
  )

  test.each(["notsubstack.com", "substack.com.evil.example", "substack.co", "evil-substack.com", ""])(
    "%p is not Substack",
    (host) => {
      expect(isSubstackHost(host)).toBe(false)
    },
  )
})

describe("publicNameProblem", () => {
  test.each([
    ["8.8.8.8", "address"],
    ["127.0.0.1", "address"],
    ["2606:4700:4700::1111", "address"],
    ["[2606:4700:4700::1111]", "address"],
    ["::1", "address"],
    ["[::1]", "address"],
    ["[::FFFF:127.0.0.1]", "address"],
    ["8.8.8.8.", "address"],
    ["", "no_dot"],
    [".", "no_dot"],
    ["intranet", "no_dot"],
    ["INTRANET.", "no_dot"],
    ["printer.local", "local_suffix"],
    ["PRINTER.LOCAL.", "local_suffix"],
    ["db.internal", "local_suffix"],
    ["nas.lan", "local_suffix"],
    ["router.home", "local_suffix"],
    ["app.localhost", "local_suffix"],
    ["a.b.internal", "local_suffix"],
    ["local", "local_suffix"],
    ["internal", "local_suffix"],
    ["lan", "local_suffix"],
    ["home", "local_suffix"],
    ["localhost", "local_suffix"],
    ["LOCALHOST.", "local_suffix"],
  ] as const)("%p -> %p", (host, expected) => {
    expect(publicNameProblem(host)).toBe(expected)
  })

  test.each([
    "example.com",
    "Example.COM.",
    "www.example.org",
    "blog.example.co.uk",
    "locale.example.com",
    "homepage.example.com",
    "example.homes",
    "1.2.3.4.example.com",
  ])("%p may be looked up", (host) => {
    expect(publicNameProblem(host)).toBeUndefined()
  })
})
