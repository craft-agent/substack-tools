import { afterEach, describe, expect, test } from "bun:test"
import { FORM_REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS } from "./client"
import { closeFakeClients, FAKE_COOKIE_HEADER, fakeClient, jsonReply, timerDelays, toolError } from "./client.testing"
import { WRITE_CALL_TIMEOUT_MS } from "./paced-call"

afterEach(closeFakeClients)

const FORM_URL = "https://x.substack.com/api/v1/image?q=1"

/** Characters a form must escape, and some that are not ASCII. */
const FIELDS = { image: "data:image/png;base64,a+b/c==", note: "a & b = c é日本", "k&=": "v+w" }

/** What `FIELDS` come to on the wire. */
const ENCODED =
  "image=data%3Aimage%2Fpng%3Bbase64%2Ca%2Bb%2Fc%3D%3D&note=a+%26+b+%3D+c+%C3%A9%E6%97%A5%E6%9C%AC&k%26%3D=v%2Bw"

/** A call limit that leaves room for a form's own: that of a call that writes. */
const ROOMY_LIMIT_MS = WRITE_CALL_TIMEOUT_MS

describe("sendForm", () => {
  test("posts the encoded fields as a form with the cookies, and gives the reply's JSON", async () => {
    const fake = await fakeClient(() => jsonReply({ url: "https://img.example/1.png" }))
    expect(await fake.client.sendForm(FORM_URL, FIELDS)).toEqual({ url: "https://img.example/1.png" })
    const [request, ...others] = fake.server.requests
    expect(others).toEqual([])
    expect(request).toMatchObject({
      method: "POST",
      url: "/api/v1/image?q=1",
      host: "x.substack.com",
      body: ENCODED,
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        cookie: FAKE_COOKIE_HEADER,
        accept: "application/json",
        "content-length": String(Buffer.byteLength(ENCODED)),
      },
    })
    expect(fake.pinned).toEqual([undefined])
    expect(fake.client.report()).toEqual({ contacted: true, wrote: true })
  })

  test("the body is what URLSearchParams makes, and reads back to the fields", async () => {
    const fake = await fakeClient()
    await fake.client.sendForm(FORM_URL, FIELDS)
    const { body } = fake.server.requests[0]!
    expect(body).toBe(new URLSearchParams(FIELDS).toString())
    expect(Object.fromEntries(new URLSearchParams(body))).toEqual(FIELDS)
  })

  test("no fields is an empty body, still a form", async () => {
    const fake = await fakeClient()
    await fake.client.sendForm(FORM_URL, {})
    expect(fake.server.requests[0]).toMatchObject({
      body: "",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    })
  })

  test("an empty 2xx body is null", async () => {
    const fake = await fakeClient(() => ({ status: 204 }))
    expect(await fake.client.sendForm(FORM_URL, FIELDS)).toBeNull()
  })

  test("is refused for a host that is not Substack's, before anything is sent or looked up", async () => {
    const fake = await fakeClient()
    const error = await toolError(fake.client.sendForm("https://example.com/upload", FIELDS))
    expect(error).toMatchObject({ code: "invalid_argument", details: { reason: "not_substack" } })
    expect(fake.server.requests).toHaveLength(0)
    expect(fake.lookup.calls).toEqual([])
    expect(fake.client.report()).toEqual({ contacted: false, wrote: false })
  })

  test("is not redirected: uncertain, and sent once", async () => {
    const fake = await fakeClient(() => ({ status: 307, headers: { location: "https://substack.com/api/v1/b" } }))
    const error = await toolError(fake.client.sendForm(FORM_URL, FIELDS))
    expect(error).toMatchObject({ code: "uncertain", details: { reason: "redirect" } })
    expect(fake.server.requests).toHaveLength(1)
  })

  test("a 500 is uncertain and a 400 is upstream_error, each sent once", async () => {
    const fake = await fakeClient(() => ({ status: 500 }))
    expect(await toolError(fake.client.sendForm(FORM_URL, FIELDS))).toMatchObject({
      code: "uncertain",
      details: { reason: "status", status: 500 },
    })
    expect(fake.server.requests).toHaveLength(1)
    const refused = await fakeClient(() => ({ status: 400 }))
    expect(await toolError(refused.client.sendForm(FORM_URL, FIELDS))).toMatchObject({ code: "upstream_error" })
    expect(refused.server.requests).toHaveLength(1)
  })
})

describe("the time a form may take", () => {
  test("is 120 s, where a request of any other kind gets 30 s", async () => {
    const form = await fakeClient(undefined, { limitMs: ROOMY_LIMIT_MS })
    const formDelays = await timerDelays(() => form.client.sendForm(FORM_URL, FIELDS))
    expect(formDelays).toContain(FORM_REQUEST_TIMEOUT_MS)
    expect(formDelays).not.toContain(REQUEST_TIMEOUT_MS)

    const json = await fakeClient(undefined, { limitMs: ROOMY_LIMIT_MS })
    const jsonDelays = await timerDelays(() => json.client.send("POST", FORM_URL, FIELDS))
    expect(jsonDelays).toContain(REQUEST_TIMEOUT_MS)
    expect(jsonDelays).not.toContain(FORM_REQUEST_TIMEOUT_MS)
  })

  test("is what is left of the call's time when that is less", async () => {
    const fake = await fakeClient(undefined, { limitMs: ROOMY_LIMIT_MS })
    fake.clock.advance(ROOMY_LIMIT_MS - 45_000)
    const delays = await timerDelays(() => fake.client.sendForm(FORM_URL, FIELDS))
    expect(delays).toContain(45_000)
    expect(delays).not.toContain(FORM_REQUEST_TIMEOUT_MS)
  })

  test("a call whose time is up sends nothing", async () => {
    const fake = await fakeClient(undefined, { limitMs: 0 })
    expect((await toolError(fake.client.sendForm(FORM_URL, FIELDS))).details).toEqual({ reason: "timeout" })
    expect(fake.server.requests).toHaveLength(0)
    expect(fake.client.report()).toEqual({ contacted: false, wrote: false })
  })
})

describe("send beside sendForm", () => {
  test("keeps its JSON body and content type, and a form's request leaves nothing behind", async () => {
    const fake = await fakeClient()
    await fake.client.sendForm(FORM_URL, FIELDS)
    await fake.client.send("POST", "https://x.substack.com/api/v1/drafts", { title: "Hé" })
    await fake.client.send("DELETE", "https://x.substack.com/api/v1/drafts/1")
    const [, json, bare] = fake.server.requests
    expect(json).toMatchObject({ body: '{"title":"Hé"}', headers: { "content-type": "application/json" } })
    expect(bare).toMatchObject({ method: "DELETE", body: "" })
    expect(Object.keys(bare!.headers)).not.toContain("content-type")
  })
})
