import { afterEach, describe, expect, test } from "bun:test"
import { doc, p } from "../document/builders.testing"
import { failure } from "../substack/client-reply"
import { OWN_PUBLICATION } from "../substack/own-publication.testing"
import { cleanUpCreate } from "./create.testing"
import { viewUrl } from "./drafts.testing"
import { readRelease } from "./release-look"
import { releaseFixture } from "./release.testing"
import { existingDraft, OLD_TITLE, scheduledDraft } from "./update.testing"

afterEach(cleanUpCreate)

/** What `readRelease` makes of the draft the fake answers with `reply`, with the requests it made. */
async function read(reply: () => unknown) {
  const fixture = await releaseFixture({ draft: reply })
  const { result } = await fixture.call({ kind: "write" }, (client) => readRelease(client, OWN_PUBLICATION, 7))
  return { shown: result, requests: fixture.call.requests }
}

describe("a read of the release after a write", () => {
  test("shows the draft as shaped, its release times sorted and that it is not published", async () => {
    const reply = existingDraft({
      postSchedules: [{ trigger_at: "2026-12-21T08:00:00.000Z" }, { trigger_at: "2026-12-20T08:00:00.000Z" }],
    })
    const { shown, requests } = await read(() => reply)
    expect(shown?.scheduled).toEqual(["2026-12-20T08:00:00.000Z", "2026-12-21T08:00:00.000Z"])
    expect(shown?.published).toBe(false)
    expect(shown?.draft).toMatchObject({
      id: 7,
      title: OLD_TITLE,
      scheduled_for: "2026-12-21T08:00:00.000Z",
      emails_on_release: true,
    })
    expect(requests).toEqual([viewUrl(7)])
  })

  test("shows no release for a draft that has none, and its email setting as it is", async () => {
    const { shown } = await read(() => existingDraft({ should_send_email: false }))
    expect(shown?.scheduled).toEqual([])
    expect(shown?.draft).toMatchObject({ scheduled_for: null, emails_on_release: false })
  })

  test("shows a draft that is published as published", async () => {
    const { shown } = await read(() => existingDraft({ is_published: true }))
    expect(shown?.published).toBe(true)
  })

  test.each([[false], [null], ["true"], [1], [undefined]])(
    "a published flag that is %p is not published",
    async (flag) => {
      const { shown } = await read(() => existingDraft({ is_published: flag }))
      expect(shown?.published).toBe(false)
    },
  )

  test("keeps a release time that is not a date, as Substack gave it", async () => {
    const { shown } = await read(() => existingDraft({ postSchedules: [{ trigger_at: "soon" }] }))
    expect(shown?.scheduled).toEqual(["soon"])
  })

  test("is the draft whatever its body holds", async () => {
    const { shown } = await read(() =>
      scheduledDraft("2026-12-20T08:00:00.000Z", { draft_body: JSON.stringify(doc(p())) }),
    )
    expect(shown?.scheduled).toEqual(["2026-12-20T08:00:00.000Z"])
  })

  test.each([
    ["a reply that is no draft", []],
    ["null", null],
    ["a reply with no id", { is_published: false }],
    ["another draft", existingDraft({ id: 8 })],
  ])("is null for %s", async (_name, reply) => {
    expect((await read(() => reply)).shown).toBeNull()
  })

  test("never throws: a read that fails is null", async () => {
    for (const error of [failure("upstream_error", "status", "no", { status: 502 }), new Error("broken")]) {
      const { shown, requests } = await read(() => {
        throw error
      })
      expect(shown).toBeNull()
      expect(requests).toEqual([viewUrl(7)])
    }
  })
})
