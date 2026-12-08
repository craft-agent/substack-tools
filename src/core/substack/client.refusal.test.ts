import { afterEach, describe, expect, test } from "bun:test"
import type { ErrorCode } from "../errors"
import { closeFakeClients, fakeClient, toolError } from "./client.testing"

afterEach(closeFakeClients)

const NAMES = {
  "private.example.com": ["10.0.0.5"],
  "mixed.example.com": ["93.184.216.34", "192.168.1.9"],
  "gone.example.com": "unresolved",
} as const

/** URL, code, reason, and whether the name is looked up before the refusal. */
const REFUSALS: readonly (readonly [string, ErrorCode, string, boolean])[] = [
  ["http://substack.com/a", "invalid_argument", "scheme", false],
  ["http://example.com/a", "invalid_argument", "scheme", false],
  ["https://user:hunter2@substack.com/a", "invalid_argument", "credentials", false],
  ["https://user:hunter2@example.com/a", "invalid_argument", "credentials", false],
  ["https://substack.com:8443/a", "invalid_argument", "port", false],
  ["https://example.com:8443/a", "invalid_argument", "port", false],
  ["https://93.184.216.34/a", "invalid_argument", "address", false],
  ["https://[2606:2800:220:1::1]/a", "invalid_argument", "address", false],
  ["https://intranet/a", "invalid_argument", "no_dot", false],
  ["https://printer.local/a", "invalid_argument", "local_suffix", false],
  ["https://private.example.com/a", "invalid_argument", "private_address", true],
  ["https://mixed.example.com/a", "invalid_argument", "private_address", true],
  ["https://gone.example.com/a", "not_found", "unresolved", true],
]

describe("a read refused before it is sent", () => {
  for (const [url, code, reason, looksUp] of REFUSALS) {
    test(`${url} is ${code} (${reason})`, async () => {
      const fake = await fakeClient(undefined, { names: NAMES })
      const error = await toolError(fake.client.get(url))
      expect(error).toMatchObject({ code, details: { reason } })
      expect(error.message).toContain(new URL(url).host)
      expect(error.message).not.toContain("hunter2")
      expect(fake.server.requests).toHaveLength(0)
      expect(fake.server.connects).toHaveLength(0)
      expect(fake.lookup.calls).toEqual(looksUp ? [new URL(url).hostname] : [])
      expect(fake.client.report()).toEqual({ contacted: false, wrote: false })
    })
  }

  test("a URL that is no URL is invalid_argument, and the text is not echoed", async () => {
    const fake = await fakeClient()
    const error = await toolError(fake.client.get("not a url?token=abc"))
    expect(error).toMatchObject({ code: "invalid_argument", details: { reason: "url" } })
    expect(error.message).not.toContain("token")
    expect(fake.server.requests).toHaveLength(0)
  })

  test("a write to a URL with credentials or another scheme is invalid_argument", async () => {
    const fake = await fakeClient()
    for (const url of ["http://substack.com/a", "https://u:p@substack.com/a", "https://substack.com:444/a"]) {
      expect(await toolError(fake.client.send("POST", url, {}))).toMatchObject({ code: "invalid_argument" })
    }
    expect(fake.server.requests).toHaveLength(0)
  })
})
