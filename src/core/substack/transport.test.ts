import { afterEach, describe, expect, test } from "bun:test"
import { gzipSync } from "node:zlib"
import { send, TransportError } from "./transport"
import { rejected, replyServer, testRequest } from "./transport.testing"

const { serve, close } = replyServer()

afterEach(close)

describe("send", () => {
  test("sends a GET with its headers as given, plus accept-encoding: gzip", async () => {
    const fake = await serve({ body: "ok" })
    await send(testRequest({ headers: { "x-one": "1", cookie: "a=b" } }), fake.connect)
    expect(fake.requests).toHaveLength(1)
    expect(fake.requests[0]).toMatchObject({
      method: "GET",
      url: "/api/v1/x?q=1",
      host: "substack.com",
      body: "",
      headers: { "x-one": "1", cookie: "a=b", "accept-encoding": "gzip" },
    })
    expect(fake.requests[0]!.headers["content-length"]).toBeUndefined()
  })

  test("overrides an accept-encoding and a content-length the caller passed", async () => {
    const fake = await serve()
    const headers = { "Accept-Encoding": "br", "Content-Length": "999" }
    await send(testRequest({ method: "POST", headers, body: "abc" }), fake.connect)
    expect(fake.requests[0]!.headers).toMatchObject({ "accept-encoding": "gzip", "content-length": "3" })
  })

  test("connects with agent: false and no address-level options", async () => {
    const fake = await serve()
    await send(testRequest(), fake.connect)
    expect(fake.connects[0]).toMatchObject({ protocol: "https:", hostname: "substack.com", agent: false })
    expect(fake.connects[0]).not.toHaveProperty("servername")
    expect(fake.connects[0]).not.toHaveProperty("rejectUnauthorized")
  })

  test("sends a POST with a string body and its byte length", async () => {
    const fake = await serve()
    await send(testRequest({ method: "POST", body: "héllo" }), fake.connect)
    expect(fake.requests[0]).toMatchObject({ method: "POST", body: "héllo" })
    expect(fake.requests[0]!.headers["content-length"]).toBe("6")
  })

  test("sends a PUT with a body of bytes", async () => {
    const fake = await serve()
    await send(testRequest({ method: "PUT", body: new Uint8Array([104, 105, 0, 33]) }), fake.connect)
    expect(fake.requests[0]).toMatchObject({ method: "PUT", body: "hi\0!" })
    expect(fake.requests[0]!.headers["content-length"]).toBe("4")
  })

  test("returns the status, the body and the headers in lowercase, without set-cookie", async () => {
    const fake = await serve({
      status: 201,
      headers: { "Content-Type": "application/json", "Set-Cookie": "sid=abcdefgh", "X-Custom": "yes" },
      body: '{"a":1}',
    })
    const response = await send(testRequest(), fake.connect)
    expect(response.status).toBe(201)
    expect(response.body.toString("utf8")).toBe('{"a":1}')
    expect(response.headers).toMatchObject({ "content-type": "application/json", "x-custom": "yes" })
    expect(response.headers).not.toHaveProperty("set-cookie")
  })

  test("returns an error status as it is", async () => {
    const fake = await serve({ status: 429, headers: { "Retry-After": "120" }, body: "slow down" })
    const response = await send(testRequest(), fake.connect)
    expect(response.status).toBe(429)
    expect(response.headers["retry-after"]).toBe("120")
  })

  test("decodes a gzip body", async () => {
    const fake = await serve({ body: "x".repeat(5000), gzip: true })
    const response = await send(testRequest(), fake.connect)
    expect(response.body.toString("utf8")).toBe("x".repeat(5000))
  })

  test("passes a body with an identity encoding through", async () => {
    const fake = await serve({ headers: { "Content-Encoding": "identity" }, body: "plain" })
    expect((await send(testRequest(), fake.connect)).body.toString("utf8")).toBe("plain")
  })

  test("decodes a gzip body sent in pieces", async () => {
    const body = gzipSync("y".repeat(2000))
    const fake = await serve({ headers: { "Content-Encoding": "gzip" }, body, trickle: { chunk: 7, everyMs: 0 } })
    expect((await send(testRequest(), fake.connect)).body.toString("utf8")).toBe("y".repeat(2000))
  })

  test("an empty body is an empty buffer", async () => {
    const fake = await serve({ status: 204 })
    const response = await send(testRequest(), fake.connect)
    expect(response.status).toBe(204)
    expect(response.body).toHaveLength(0)
  })

  test("a reply without a body is not decoded, whatever encoding it names", async () => {
    const fake = await serve({ status: 304, headers: { "Content-Encoding": "gzip" } })
    const response = await send(testRequest(), fake.connect)
    expect(response.status).toBe(304)
    expect(response.body).toHaveLength(0)
  })

  test("a URL that is not https is refused before connecting", async () => {
    const fake = await serve()
    const error = await rejected(send(testRequest({ url: new URL("http://substack.com/x") }), fake.connect))
    expect(error).toBeInstanceOf(TransportError)
    expect(error).toMatchObject({ kind: "refused", contacted: false })
    expect(fake.connects).toHaveLength(0)
  })
})
