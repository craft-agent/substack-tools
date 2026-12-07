import { afterEach, describe, expect, test } from "bun:test"
import {
  closeFakeClients,
  fakeClient,
  FAKE_COOKIE_HEADER,
  jsonReply,
  pinnedAddresses,
  PUBLIC_ADDRESS,
  toolError,
} from "./client.testing"

afterEach(closeFakeClients)

const USER_AGENT_PATTERN = /^Mozilla\/5\.0 .*Chrome\/131\.0\.0\.0 Safari\/537\.36$/

describe("the session a request goes with", () => {
  for (const url of ["https://substack.com/api/v1/a", "https://x.substack.com/api/v1/a"]) {
    test(`${new URL(url).host} gets the cookies and no pinned lookup`, async () => {
      const fake = await fakeClient(() => jsonReply({ ok: true }))
      expect(await fake.client.get(url)).toEqual({ ok: true })
      expect(fake.server.requests[0]!.headers.cookie).toBe(FAKE_COOKIE_HEADER)
      expect(fake.pinned).toEqual([undefined])
      expect(fake.lookup.calls).toEqual([])
    })
  }

  test("another host gets no cookie, and a lookup pinned to the addresses that were checked", async () => {
    const fake = await fakeClient(() => jsonReply({}), {
      names: { "example.com": [PUBLIC_ADDRESS, "2606:2800:220:1::1"] },
    })
    await fake.client.get("https://example.com/feed")
    const [request] = fake.server.requests
    expect(request!.host).toBe("example.com")
    expect(Object.keys(request!.headers)).not.toContain("cookie")
    expect(fake.lookup.calls).toEqual(["example.com"])
    expect(await pinnedAddresses(fake.pinned[0]!)).toEqual([PUBLIC_ADDRESS, "2606:2800:220:1::1"])
  })

  test("a name is looked up once for each request", async () => {
    const fake = await fakeClient(() => jsonReply({}))
    await fake.client.get("https://example.com/a")
    await fake.client.get("https://example.com/b")
    expect(fake.lookup.calls).toEqual(["example.com", "example.com"])
  })

  test("a host that only ends like substack.com is another host", async () => {
    const fake = await fakeClient(() => jsonReply({}))
    await fake.client.get("https://notsubstack.com/a")
    expect(Object.keys(fake.server.requests[0]!.headers)).not.toContain("cookie")
    expect(fake.lookup.calls).toEqual(["notsubstack.com"])
  })
})

describe("what a request carries", () => {
  test("accept and a browser's user agent, on both sessions", async () => {
    const fake = await fakeClient(() => jsonReply({}))
    await fake.client.get("https://substack.com/a")
    await fake.client.get("https://example.com/a")
    for (const request of fake.server.requests) {
      expect(request.headers.accept).toBe("application/json")
      expect(request.headers["user-agent"]).toMatch(USER_AGENT_PATTERN)
    }
  })

  test("a read has no body and no content type", async () => {
    const fake = await fakeClient(() => jsonReply({}))
    await fake.client.get("https://substack.com/a")
    expect(fake.server.requests[0]).toMatchObject({ method: "GET", body: "" })
    expect(Object.keys(fake.server.requests[0]!.headers)).not.toContain("content-type")
  })

  test("the query stays and the fragment goes", async () => {
    const fake = await fakeClient(() => jsonReply({}))
    await fake.client.get("https://substack.com/a?x=1&y=2#section")
    expect(fake.server.requests[0]!.url).toBe("/a?x=1&y=2")
  })

  test("a URL object is as good as a string", async () => {
    const fake = await fakeClient(() => jsonReply({ n: 1 }))
    expect(await fake.client.get(new URL("https://substack.com/a"))).toEqual({ n: 1 })
  })
})

describe("send", () => {
  test("sends the method, the JSON body and its content type with the cookies", async () => {
    const fake = await fakeClient(() => jsonReply({ id: 7 }))
    expect(await fake.client.send("POST", "https://x.substack.com/api/v1/drafts", { title: "Hé", n: [1] })).toEqual({
      id: 7,
    })
    expect(fake.server.requests[0]).toMatchObject({
      method: "POST",
      url: "/api/v1/drafts",
      body: '{"title":"Hé","n":[1]}',
      headers: { "content-type": "application/json", cookie: FAKE_COOKIE_HEADER, accept: "application/json" },
    })
    expect(fake.pinned).toEqual([undefined])
  })

  test("without a body it sends none and no content type", async () => {
    const fake = await fakeClient(() => jsonReply({}))
    await fake.client.send("DELETE", "https://substack.com/api/v1/drafts/1")
    expect(fake.server.requests[0]).toMatchObject({ method: "DELETE", body: "" })
    expect(Object.keys(fake.server.requests[0]!.headers)).not.toContain("content-type")
  })

  test("a JSON null is a body", async () => {
    const fake = await fakeClient(() => jsonReply({}))
    await fake.client.send("PUT", "https://substack.com/api/v1/a", null)
    expect(fake.server.requests[0]!.body).toBe("null")
  })

  test("an empty 2xx body is null, whatever the status", async () => {
    const fake = await fakeClient(() => ({ status: 204 }))
    expect(await fake.client.send("DELETE", "https://substack.com/api/v1/a")).toBeNull()
    expect((await toolError(fake.client.get("https://substack.com/api/v1/a"))).details).toEqual({ reason: "not_json" })
  })

  test("is refused for a host that is not Substack, before anything is sent or looked up", async () => {
    const fake = await fakeClient()
    const error = await toolError(fake.client.send("POST", "https://example.com/api", { a: 1 }))
    expect(error).toMatchObject({ code: "invalid_argument", details: { reason: "not_substack" } })
    expect(error.message).toContain("example.com/api")
    expect(fake.server.requests).toHaveLength(0)
    expect(fake.lookup.calls).toEqual([])
    expect(fake.client.report().contacted).toBe(false)
  })
})
