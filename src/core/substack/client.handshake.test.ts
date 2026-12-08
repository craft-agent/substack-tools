import { afterEach, describe, expect, test } from "bun:test"
import { EventEmitter } from "node:events"
import type { ClientRequest } from "node:http"
import type { Connect } from "./transport"
import { closeFakeClients, fakeClient, MAY_HAVE_BEEN_CARRIED_OUT, toolError } from "./client.testing"

/** A write's address. */
const WRITE_URL = "https://substack.com/api/v1/drafts"

/**
 * A `connect` whose connection is made and then fails while its TLS handshake
 * has not ended: the server was reached, and nothing of the request left.
 */
function failingHandshake(): Connect {
  return (() => {
    const request = new EventEmitter() as EventEmitter & { end(): void; destroy(): void }
    request.destroy = () => {}
    request.end = () => {
      const socket = Object.assign(new EventEmitter(), { encrypted: true })
      request.emit("socket", socket)
      socket.emit("connect")
      request.emit("error", new Error("handshake failed"))
    }
    return request as unknown as ClientRequest
  }) as unknown as Connect
}

afterEach(closeFakeClients)

describe("a write whose TLS handshake failed", () => {
  test("is unreachable, not uncertain: the call made contact and wrote nothing", async () => {
    const fake = await fakeClient(undefined, { base: failingHandshake() })
    const error = await toolError(fake.client.send("POST", WRITE_URL, { a: 1 }))
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "unreachable" } })
    expect(error.message).not.toContain(MAY_HAVE_BEEN_CARRIED_OUT)
    expect(fake.client.report()).toEqual({ contacted: true, wrote: false })
  })

  test("a form is unreachable too, and wrote nothing", async () => {
    const fake = await fakeClient(undefined, { base: failingHandshake() })
    const error = await toolError(fake.client.sendForm(WRITE_URL, { image: "data" }))
    expect(error).toMatchObject({ code: "upstream_error", details: { reason: "unreachable" } })
    expect(fake.client.report()).toEqual({ contacted: true, wrote: false })
  })
})
