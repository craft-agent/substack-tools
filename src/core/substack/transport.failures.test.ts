import { afterEach, describe, expect, test } from "bun:test"
import { gzipSync } from "node:zlib"
import { send, TransportError, type Connect } from "./transport"
import {
  failingLookup,
  lookupTo,
  refusingConnect,
  rejected,
  replyServer,
  testRequest,
  type FakeReply,
} from "./transport.testing"

const { serve, close } = replyServer()

afterEach(close)

describe("send undecodable replies", () => {
  test("an encoding the transport does not know is undecodable", async () => {
    const fake = await serve({ headers: { "Content-Encoding": "br" }, body: "whatever" })
    expect(await rejected(send(testRequest(), fake.connect))).toMatchObject({ kind: "undecodable", contacted: true })
  })

  test("a body that is not gzip but says it is is undecodable", async () => {
    const fake = await serve({ headers: { "Content-Encoding": "gzip" }, body: "this is not gzip at all" })
    expect(await rejected(send(testRequest(), fake.connect))).toMatchObject({ kind: "undecodable", contacted: true })
  })

  test("a gzip stream cut short in a complete reply is undecodable", async () => {
    const whole = gzipSync("z".repeat(5000))
    const fake = await serve({ headers: { "Content-Encoding": "gzip" }, body: whole.subarray(0, whole.length - 10) })
    expect(await rejected(send(testRequest(), fake.connect))).toMatchObject({ kind: "undecodable" })
  })
})

describe("send connection failures", () => {
  test("a refused connection is unreachable and not contacted", async () => {
    const error = await rejected(send(testRequest(), await refusingConnect()))
    expect(error).toBeInstanceOf(TransportError)
    expect(error).toMatchObject({ kind: "unreachable", contacted: false })
  })

  test("a socket closed before any reply is broken and contacted", async () => {
    const fake = await serve({ destroy: true })
    expect(await rejected(send(testRequest(), fake.connect))).toMatchObject({ kind: "broken", contacted: true })
  })

  test("a body cut off halfway is broken and contacted", async () => {
    const fake = await serve({ body: "a".repeat(2000), truncate: true })
    expect(await rejected(send(testRequest(), fake.connect))).toMatchObject({ kind: "broken", contacted: true })
  })

  test("a gzip body cut off halfway is broken", async () => {
    const fake = await serve({ body: "c".repeat(100_000), gzip: true, truncate: true })
    expect(await rejected(send(testRequest(), fake.connect))).toMatchObject({ kind: "broken", contacted: true })
  })

  test("a lookup that fails is unreachable and not contacted", async () => {
    const fake = await serve({})
    const error = await rejected(send(testRequest({ lookup: failingLookup() }), fake.connect))
    expect(error).toMatchObject({ kind: "unreachable", contacted: false })
    expect(fake.requests).toHaveLength(0)
  })

  test("the lookup reaches connect untouched, and the request goes where it points", async () => {
    const fake = await serve({ body: "ok" })
    const lookup = lookupTo()
    const response = await send(testRequest({ lookup }), fake.connect)
    expect(response.status).toBe(200)
    expect(fake.connects[0]!.lookup).toBe(lookup)
    expect(fake.requests[0]!.lookup).toBe(lookup)
  })

  test("no lookup is passed when none is given", async () => {
    const fake = await serve({})
    await send(testRequest(), fake.connect)
    expect(fake.connects[0]).not.toHaveProperty("lookup")
  })

  test("connect throwing is refused and not contacted", async () => {
    const connect = (() => {
      throw new Error("Invalid character in header content [secret-value]")
    }) as unknown as Connect
    const error = await rejected(send(testRequest({ headers: { "x-token": "secret-value" } }), connect))
    expect(error).toMatchObject({ kind: "refused", contacted: false })
    expect((error as Error).message).not.toContain("secret-value")
  })
})

describe("send error messages", () => {
  const SECRET_QUERY = "token=query-secret"
  const SECRET_HEADER = "header-secret-value"
  const url = new URL(`https://substack.com/api/v1/x?${SECRET_QUERY}`)

  async function messages(): Promise<string[]> {
    const failing: FakeReply[] = [{ destroy: true }, { headers: { "Content-Encoding": "br" } }, { body: "a".repeat(9) }]
    const found: string[] = []
    for (const reply of failing) {
      const fake = await serve(reply)
      const error = await rejected(
        send(testRequest({ url, maxBytes: 4, headers: { "x-secret": SECRET_HEADER } }), fake.connect),
      )
      found.push((error as Error).message)
      await fake.close()
    }
    const unreachable = await rejected(
      send(testRequest({ url, headers: { "x-secret": SECRET_HEADER } }), await refusingConnect()),
    )
    found.push((unreachable as Error).message)
    const timeout = await rejected(send(testRequest({ url, timeoutMs: 0 }), await refusingConnect()))
    found.push((timeout as Error).message)
    return found
  }

  test("name the host and the path, never the query or a header value", async () => {
    const found = await messages()
    expect(found).toHaveLength(5)
    for (const message of found) {
      expect(message).toStartWith("substack.com/api/v1/x ")
      expect(message).not.toContain("query-secret")
      expect(message).not.toContain(SECRET_HEADER)
    }
  })

  test("carry no cause", async () => {
    const error = await rejected(send(testRequest({ timeoutMs: 0 })))
    expect((error as TransportError).cause).toBeUndefined()
    const refused = await rejected(send(testRequest(), await refusingConnect()))
    expect((refused as TransportError).cause).toBeUndefined()
  })
})
