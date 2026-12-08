import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { publicationHost, substackHost } from "./publications"

describe("substackHost", () => {
  test.each([
    ["ann", "ann.substack.com"],
    ["a", "a.substack.com"],
    ["on-the-edge", "on-the-edge.substack.com"],
    ["a".repeat(63), `${"a".repeat(63)}.substack.com`],
  ])("%s is the subdomain of %s", (subdomain, host) => {
    expect(substackHost(subdomain)).toBe(host)
  })

  test.each([
    "",
    " ann",
    "Ann",
    "ann.example",
    "ann.substack.com",
    "-ann",
    "ann-",
    "a b",
    "a".repeat(64),
    "www",
    "open",
    "api",
  ])("%p is no publication's subdomain", (subdomain) => {
    expect(substackHost(subdomain)).toBeNull()
  })
})

describe("publicationHost", () => {
  test.each([
    ["craftsamo", "craftsamo.substack.com"],
    ["craftsamo.substack.com", "craftsamo.substack.com"],
    ["https://craftsamo.substack.com/archive?sort=new", "craftsamo.substack.com"],
    ["https://www.craftsamo.substack.com", "craftsamo.substack.com"],
    [" CraftSamo ", "craftsamo.substack.com"],
    ["craftsamo.substack.com.", "craftsamo.substack.com"],
    ["craftsamo/archive", "craftsamo.substack.com"],
    ["https://open.substack.com/pub/lenny/p/x", "lenny.substack.com"],
    ["https://open.substack.com/pub/lenny", "lenny.substack.com"],
    ["www.lennysnewsletter.com", "www.lennysnewsletter.com"],
    ["https://www.LennysNewsletter.com/p/x", "www.lennysnewsletter.com"],
    ["http://example.org:8443/x", "example.org"],
    ["https://user:pw@example.org/x", "example.org"],
  ])("%s names %s", (value, host) => {
    expect(publicationHost(value)).toBe(host)
  })

  test.each([
    "",
    "   ",
    "@ann",
    "substack.com",
    "www.substack.com",
    "api.substack.com",
    "https://substack.com",
    "https://open.substack.com/",
    "https://open.substack.com/pub/",
    "https://open.substack.com/pub/-bad-/p/x",
    "https://localhost/",
    "ftp://a.substack.com",
    "a b.com",
    "127.0.0.1",
    "https://127.0.0.1/p/x",
    "https://[::1]/",
    "-bad-.substack.com",
    "example.org:8443",
    "https://",
    "//example.org",
    `${"a".repeat(64)}.substack.com`,
  ])("refuses %p as invalid_argument naming the argument", (value) => {
    let error: unknown
    try {
      publicationHost(value, "publication")
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(ToolError)
    const { code, message } = error as ToolError
    expect(code).toBe("invalid_argument")
    expect(message).toContain("`publication`")
    expect(message).toContain("open.substack.com/pub/")
  })

  test.each(["@secret-handle", "ftp://secret-host.example", "secret host.example", "secret-host.example:8443"])(
    "never echoes %p",
    (value) => {
      expect(() => publicationHost(value)).toThrow(ToolError)
      try {
        publicationHost(value)
      } catch (error) {
        expect((error as ToolError).message).not.toContain("secret")
      }
    },
  )

  test("names the argument it was given", () => {
    expect(() => publicationHost("", "site")).toThrow("`site`")
  })

  test("says a handle names a person", () => {
    expect(() => publicationHost("@ann")).toThrow("names a person")
  })
})
