import { afterEach, describe, expect, test } from "bun:test"
import { doc, p, text } from "../document/builders.testing"
import { substackCall } from "../substack/call"
import { FAKE_COOKIE_HEADER, jsonReply, PROFILE_PATH } from "../substack/client.testing"
import { ownProfile } from "../substack/own-publication.testing"
import { cleanUpPaced, contextFor, pacedFixture } from "../substack/paced-call.testing"
import { draftReply, viewArgs } from "./drafts.testing"
import { draftReadOutput } from "./schemas"
import { readDraft } from "./view"

afterEach(cleanUpPaced)

describe("the draft view through the real client", () => {
  test("asks the profile and the draft, with the cookie, as one read", async () => {
    const fixture = await pacedFixture()
    fixture.respond((request) => {
      if (request.url === PROFILE_PATH) return jsonReply(ownProfile())
      return jsonReply(draftReply(7, JSON.stringify(doc(p(text("Hello there."))))))
    })
    const result = await readDraft(viewArgs({ draft: "007" }), substackCall(contextFor(fixture), fixture.overrides))
    expect(result.markdown).toBe("Hello there.\n")
    expect(draftReadOutput.safeParse(result).success).toBe(true)
    expect(fixture.server.requests.map((request) => [request.method, request.host, request.url])).toEqual([
      ["GET", "substack.com", PROFILE_PATH],
      ["GET", "ann.substack.com", "/api/v1/drafts/7"],
    ])
    for (const request of fixture.server.requests) expect(request.headers.cookie).toBe(FAKE_COOKIE_HEADER)
    expect((await fixture.state()).reads).toHaveLength(1)
  })

  test("a bad draft costs no request and no read", async () => {
    const fixture = await pacedFixture()
    await readDraft(viewArgs({ draft: "abc" }), substackCall(contextFor(fixture), fixture.overrides)).catch(
      () => undefined,
    )
    expect(fixture.server.requests).toEqual([])
    expect((await fixture.state()).reads).toEqual([])
  })
})
