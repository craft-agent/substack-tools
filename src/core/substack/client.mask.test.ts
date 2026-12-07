import { afterEach, describe, expect, test } from "bun:test"
import type { ToolError } from "../errors"
import { MASK } from "./mask"
import {
  closeFakeClients,
  FAKE_COOKIE_HEADER,
  FAKE_COOKIE_TEXTS,
  FAKE_LLI_DECODED,
  FAKE_LLI_RAW,
  FAKE_SID,
  fakeClient,
  isProfileRequest,
  jsonReply,
  toolError,
} from "./client.testing"
import type { FakeRequest } from "./transport.testing"

afterEach(closeFakeClients)

/** Every cookie spelling found in `text`, including the whole header and a URL-encoded form of each. */
function leaks(text: string): string[] {
  const spellings = [...FAKE_COOKIE_TEXTS, FAKE_COOKIE_HEADER, encodeURIComponent(FAKE_LLI_DECODED)]
  return spellings.filter((spelling) => text.includes(spelling))
}

/** Everything an error shows. */
function shown(error: ToolError): string {
  return [error.message, JSON.stringify(error.details ?? null), error.stack, String(error.cause)].join("\n")
}

/** Answers with what it was sent: the cookie header, the pieces of it, and the path. */
function echo(request: FakeRequest) {
  return jsonReply({
    header: request.headers.cookie,
    [`key ${FAKE_SID}`]: [FAKE_LLI_RAW, FAKE_LLI_DECODED, `${FAKE_SID}-${request.url}`],
    nested: { path: request.url },
  })
}

describe("what a result shows", () => {
  test("a read's JSON has every cookie masked, in values and keys, raw and decoded", async () => {
    const fake = await fakeClient(echo)
    const value = await fake.client.get("https://substack.com/api/v1/echo")
    expect(leaks(JSON.stringify(value))).toEqual([])
    expect(JSON.stringify(value)).toContain(MASK)
    expect((value as { nested: unknown }).nested).toEqual({ path: "/api/v1/echo" })
  })

  test("a write's JSON and the profile are masked the same way", async () => {
    const fake = await fakeClient((request) =>
      isProfileRequest(request) ? jsonReply({ id: 1, token: FAKE_SID }) : echo(request),
    )
    expect(leaks(JSON.stringify(await fake.client.send("POST", "https://substack.com/echo", {})))).toEqual([])
    const profile = await fake.client.profile()
    expect(profile).toEqual({ id: 1, token: MASK })
  })

  test("a value shorter than eight characters is not masked", async () => {
    const fake = await fakeClient(() => jsonReply({ flag: "true", n: 1 }))
    expect(await fake.client.get("https://substack.com/a")).toEqual({ flag: "true", n: 1 })
  })
})

describe("what an error shows", () => {
  test("a 500 whose body echoes the cookies shows none of it", async () => {
    const fake = await fakeClient((request) => ({
      status: 500,
      body: JSON.stringify({ cookie: request.headers.cookie }),
    }))
    const error = await toolError(fake.client.get("https://substack.com/api/v1/a"))
    expect(error.details).toEqual({ reason: "status", status: 500 })
    expect(leaks(shown(error))).toEqual([])
  })

  test("a path that holds a cookie is masked in the message", async () => {
    const fake = await fakeClient(() => ({ status: 404 }))
    const error = await toolError(fake.client.get(`https://substack.com/${FAKE_SID}/x?c=${FAKE_SID}`))
    expect(error.message).toContain(`${MASK}/x`)
    expect(leaks(shown(error))).toEqual([])
  })

  test("a refused redirect whose location holds a cookie names a host with it masked", async () => {
    const location = `http://${FAKE_SID}.example.com/p?c=${FAKE_LLI_RAW}`
    const fake = await fakeClient(() => ({ status: 302, headers: { location } }))
    const error = await toolError(fake.client.get("https://substack.com/a"))
    expect(error.details).toEqual({ reason: "redirect_refused" })
    expect(error.message).toContain(`${MASK}.example.com`)
    expect(leaks(shown(error))).toEqual([])
  })

  test("a redirect to Substack with cookies in its location is followed, and the failure there is masked", async () => {
    const location = `https://substack.com/${FAKE_SID}?c=${FAKE_LLI_RAW}`
    const fake = await fakeClient((request) =>
      request.url === "/a" ? { status: 301, headers: { location } } : { status: 410 },
    )
    const error = await toolError(fake.client.get("https://substack.com/a"))
    expect(error.details).toEqual({ reason: "status", status: 410 })
    expect(leaks(shown(error))).toEqual([])
  })

  test("a too-many-redirects failure on a path with a cookie is masked", async () => {
    const fake = await fakeClient(() => ({ status: 302, headers: { location: `/${FAKE_SID}` } }))
    const error = await toolError(fake.client.get("https://substack.com/a"))
    expect(error.details).toEqual({ reason: "too_many_redirects" })
    expect(leaks(shown(error))).toEqual([])
  })

  test("the report holds nothing of a cookie after any of them", async () => {
    const fake = await fakeClient(() => ({ status: 401 }))
    await toolError(fake.client.get(`https://substack.com/${FAKE_SID}`))
    expect(leaks(JSON.stringify(fake.client.report()))).toEqual([])
  })
})

describe("cookies a reply sets", () => {
  test("are not kept: the header sent stays what was supplied", async () => {
    const fake = await fakeClient((request) =>
      jsonReply({ n: request.url.length }, { headers: { "set-cookie": "substack.sid=intruder-value-123; Path=/" } }),
    )
    await fake.client.get("https://substack.com/a")
    await fake.client.get("https://substack.com/bb")
    await fake.client.send("POST", "https://x.substack.com/c", {})
    for (const request of fake.server.requests) expect(request.headers.cookie).toBe(FAKE_COOKIE_HEADER)
  })

  test("never reach a custom host", async () => {
    const fake = await fakeClient((request) =>
      request.url === "/a"
        ? {
            status: 302,
            headers: { location: "https://example.com/b", "set-cookie": "substack.sid=intruder-value-123" },
          }
        : jsonReply({}),
    )
    await fake.client.get("https://substack.com/a")
    expect(Object.keys(fake.server.requests[1]!.headers)).not.toContain("cookie")
  })
})
