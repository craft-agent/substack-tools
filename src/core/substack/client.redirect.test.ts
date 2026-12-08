import { afterEach, describe, expect, test } from "bun:test"
import { MAX_REDIRECTS } from "./client"
import { closeFakeClients, fakeClient, FAKE_COOKIE_HEADER, jsonReply, toolError } from "./client.testing"
import type { FakeReply, FakeRequest } from "./transport.testing"

afterEach(closeFakeClients)

const REDIRECT_STATUSES = [301, 302, 303, 307, 308]

const NAMES = { "private.example.com": ["10.0.0.5"], "gone.example.com": "unresolved" } as const

/** Redirects `from` to `location` and answers everything else with `{ done: true }`. */
function redirectFrom(path: string, location: string, status = 302) {
  return (request: FakeRequest): FakeReply =>
    request.url === path ? { status, headers: { location } } : jsonReply({ done: true })
}

describe("redirects of a read", () => {
  for (const status of REDIRECT_STATUSES) {
    test(`${status} is followed with a GET`, async () => {
      const fake = await fakeClient(redirectFrom("/a", "https://substack.com/b", status))
      expect(await fake.client.get("https://substack.com/a")).toEqual({ done: true })
      expect(fake.server.requests.map((request) => [request.method, request.url])).toEqual([
        ["GET", "/a"],
        ["GET", "/b"],
      ])
    })
  }

  test("a relative location is resolved against the current URL, the fragment dropped", async () => {
    const fake = await fakeClient(redirectFrom("/x/y?q=1", "../z?k=2#top"))
    await fake.client.get("https://substack.com/x/y?q=1")
    expect(fake.server.requests.map((request) => request.url)).toEqual(["/x/y?q=1", "/z?k=2"])
  })

  test("a location without a host stays on the current one", async () => {
    const fake = await fakeClient(redirectFrom("/a", "/b"))
    await fake.client.get("https://x.substack.com/a")
    expect(fake.server.requests.map((request) => request.host)).toEqual(["x.substack.com", "x.substack.com"])
  })

  test("a hop from Substack to another host drops the cookies and pins the name", async () => {
    const fake = await fakeClient(redirectFrom("/a", "https://example.com/p"))
    await fake.client.get("https://substack.com/a")
    const [first, second] = fake.server.requests
    expect(first!.headers.cookie).toBe(FAKE_COOKIE_HEADER)
    expect(second!.host).toBe("example.com")
    expect(Object.keys(second!.headers)).not.toContain("cookie")
    expect(fake.pinned.map((lookup) => lookup !== undefined)).toEqual([false, true])
    expect(fake.lookup.calls).toEqual(["example.com"])
  })

  test("a hop back to Substack carries the cookies again", async () => {
    const fake = await fakeClient((request) =>
      request.host === "example.com"
        ? { status: 301, headers: { location: "https://x.substack.com/api/p" } }
        : jsonReply({ done: true }),
    )
    await fake.client.get("https://example.com/a")
    const [first, second] = fake.server.requests
    expect(Object.keys(first!.headers)).not.toContain("cookie")
    expect(second).toMatchObject({ host: "x.substack.com", headers: { cookie: FAKE_COOKIE_HEADER } })
    expect(fake.pinned.map((lookup) => lookup !== undefined)).toEqual([true, false])
  })

  test("follows three redirects, which is the most", async () => {
    const fake = await fakeClient((request) => {
      const step = Number(request.url.slice(1))
      return step < MAX_REDIRECTS ? { status: 302, headers: { location: `/${step + 1}` } } : jsonReply({ done: true })
    })
    expect(await fake.client.get("https://substack.com/0")).toEqual({ done: true })
    expect(fake.server.requests).toHaveLength(MAX_REDIRECTS + 1)
  })

  test("a fourth redirect fails, and no fifth request is sent", async () => {
    const fake = await fakeClient((request) => ({
      status: 302,
      headers: { location: `/${Number(request.url.slice(1)) + 1}` },
    }))
    const error = await toolError(fake.client.get("https://substack.com/0"))
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "too_many_redirects" } })
    expect(error.message).toContain("substack.com/3")
    expect(fake.server.requests.map((request) => request.url)).toEqual(["/0", "/1", "/2", "/3"])
    expect(fake.client.report().contacted).toBe(true)
  })

  test("a redirect status without a location is an ordinary status", async () => {
    const fake = await fakeClient(() => ({ status: 302 }))
    const error = await toolError(fake.client.get("https://substack.com/a"))
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "status", status: 302 } })
    expect(fake.server.requests).toHaveLength(1)
  })
})

describe("a hop that breaks the rules", () => {
  const HOPS = [
    ["a private address", "https://private.example.com/secret?token=abc", "private.example.com"],
    ["a name that does not resolve", "https://gone.example.com/p", "gone.example.com"],
    ["an address literal", "https://127.0.0.1/p", "127.0.0.1"],
    ["a name without a dot", "https://intranet/p", "intranet"],
    ["an http URL", "http://example.com/p?token=abc", "example.com"],
    ["a URL with credentials", "https://u:hunter2@example.com/p", "example.com"],
    ["a port", "https://example.com:8443/p", "example.com:8443"],
  ] as const

  for (const [name, location, host] of HOPS) {
    test(`to ${name} is redirect_refused, naming the host only`, async () => {
      const fake = await fakeClient(redirectFrom("/a", location), { names: NAMES })
      const error = await toolError(fake.client.get("https://substack.com/a"))
      expect(error).toMatchObject({ code: "upstream_error", details: { reason: "redirect_refused" } })
      expect(error.message).toContain(host)
      for (const leaked of ["token", "abc", "hunter2", "/secret", "/p"]) expect(error.message).not.toContain(leaked)
      expect(fake.server.requests).toHaveLength(1)
      expect(fake.client.report().contacted).toBe(true)
    })
  }

  test("to an address that is no URL is redirect_refused", async () => {
    const fake = await fakeClient(redirectFrom("/a", "https://"))
    const error = await toolError(fake.client.get("https://substack.com/a"))
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "redirect_refused" } })
    expect(fake.server.requests).toHaveLength(1)
  })
})

describe("send and redirects", () => {
  for (const status of REDIRECT_STATUSES) {
    test(`${status} is not followed`, async () => {
      const fake = await fakeClient(() => ({ status, headers: { location: "https://substack.com/b" } }))
      const error = await toolError(fake.client.send("POST", "https://substack.com/a", { a: 1 }))
      expect(error).toMatchObject({ code: "uncertain", details: { reason: "redirect" } })
      expect(fake.server.requests).toHaveLength(1)
      expect(fake.client.report()).toMatchObject({ contacted: true, wrote: true })
    })
  }

  test("a redirect status without a location is an ordinary status", async () => {
    const fake = await fakeClient(() => ({ status: 307 }))
    const error = await toolError(fake.client.send("POST", "https://substack.com/a", {}))
    expect(error.details).toEqual({ reason: "status", status: 307 })
  })
})
