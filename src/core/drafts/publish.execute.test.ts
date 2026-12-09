import { afterEach, describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { doc, p } from "../document/builders.testing"
import { PROFILE_URL } from "../substack/client"
import { toolError } from "../substack/client.testing"
import { LEDGER_FILE } from "../substack/outbox-ledger"
import { readUnsettledWrites } from "../substack/outbox-read"
import { listOutbox } from "../substack/outbox.testing"
import { ownMembership, profileWith } from "../substack/own-publication.testing"
import { NOW } from "../substack/pacing.testing"
import { cleanUpCreate } from "./create.testing"
import { prepublishReply, viewUrl } from "./drafts.testing"
import { draftPublishOutput } from "./publish-schemas"
import { publishDraft } from "./publish-send"
import {
  publishArgs,
  publishedPost,
  PUBLISH_URL,
  PUBLISH_READS,
  releaseFixture,
  SUMMARY_URL,
  type ReleaseFixture,
} from "./release.testing"
import { draftRevision } from "./revision"
import { existingDraft, outboxEntries, scheduledDraft } from "./update.testing"

afterEach(cleanUpCreate)

/** Checks that a refused call sent nothing that changes the account, opened no ledger and counts no write. */
async function expectNothingSent(fixture: ReleaseFixture): Promise<void> {
  expect(fixture.call.writes).toEqual([])
  const { result } = await fixture.call({ kind: "write" }, async (client) => client.report())
  expect(result.wrote).toBe(false)
  expect(await outboxEntries(fixture)).toEqual([])
  expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
}

describe("publishing a draft", () => {
  test.each([
    [true, { send: true, share_automatically: false }],
    [false, { send: false, share_automatically: false }],
  ])("with send_email %p sends one POST to the draft's publish address with %p", async (sendEmail, body) => {
    const fixture = await releaseFixture()
    await publishDraft(publishArgs({ send_email: sendEmail }), fixture.ctx, fixture.call)
    expect(fixture.call.writes).toHaveLength(1)
    const [write] = fixture.publishes()
    expect(write?.method).toBe("POST")
    expect(write?.url.href).toBe(PUBLISH_URL)
    expect(write?.json).toEqual(body)
  })

  test("is one call of the write kind: the profile, the draft, Substack's checks, then the publication; no summary", async () => {
    const fixture = await releaseFixture()
    await publishDraft(publishArgs({ account: "default" }), fixture.ctx, fixture.call)
    expect(fixture.call.calls).toEqual([{ account: "default", kind: "write" }])
    expect(fixture.call.requests).toEqual(PUBLISH_READS)
    expect(fixture.call.requests).not.toContain(SUMMARY_URL)
    expect(fixture.call.writes.map((write) => `${write.method} ${write.url.pathname}`)).toEqual([
      "POST /api/v1/drafts/7/publish",
    ])
  })

  test("its result names the account, the publication, the post, whether an email was asked for and what cannot be undone", async () => {
    const fixture = await releaseFixture()
    const result = await publishDraft(publishArgs(), fixture.ctx, fixture.call)
    expect(result).toEqual({
      account: "default",
      publication: { name: "Ann's Letter", host: "ann.substack.com", role: "admin" },
      post: { id: 7, slug: "old-title-9137", url: "https://ann.substack.com/p/old-title-9137" },
      email_requested: true,
      note: "The post is public now, and Substack was asked to email it to subscribers. Neither can be undone.",
    })
    expect(draftPublishOutput.safeParse(result).success).toBe(true)
  })

  test("without an email the result says so", async () => {
    const fixture = await releaseFixture()
    const result = await publishDraft(publishArgs({ send_email: false }), fixture.ctx, fixture.call)
    expect(result.email_requested).toBe(false)
    expect(result.note).toBe("The post is public now, and no email was asked for. Publishing cannot be undone.")
  })

  test("suggestions alone do not stop it", async () => {
    const fixture = await releaseFixture({ prepublish: () => prepublishReply({ errors: [] }) })
    await publishDraft(publishArgs(), fixture.ctx, fixture.call)
    expect(fixture.publishes()).toHaveLength(1)
  })

  test("writes the step down with the tool, the publication and the draft before it is sent, and leaves nothing behind when it is done", async () => {
    let seen: unknown
    const fixture = await releaseFixture({
      publish: async () => {
        const [dir] = await listOutbox(fixture.outbox.paths)
        seen = JSON.parse(await readFile(join(fixture.outbox.paths.outbox, dir!, LEDGER_FILE), "utf8"))
        return publishedPost()
      },
    })
    await publishDraft(publishArgs(), fixture.ctx, fixture.call)
    expect(seen).toMatchObject({
      tool: "substack_draft_publish",
      publication: "ann.substack.com",
      draft: 7,
      steps: [{ step: "publish", decisive: true, status: "sending" }],
    })
    expect(await listOutbox(fixture.outbox.paths)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
  })
})

describe("the post a publication gives", () => {
  const MEMBERSHIP = { custom_domain: "letters.example.com" }

  test.each([
    ["a slug and a link", publishedPost(), "old-title-9137", "https://ann.substack.com/p/old-title-9137"],
    [
      "a link on another host",
      publishedPost({ canonical_url: "https://other.example/p/x" }),
      "old-title-9137",
      "https://other.example/p/x",
    ],
    [
      "a slug and no link",
      publishedPost({ canonical_url: undefined }),
      "old-title-9137",
      "https://ann.substack.com/p/old-title-9137",
    ],
    [
      "a link that is not https",
      publishedPost({ canonical_url: "http://ann.substack.com/p/x" }),
      "old-title-9137",
      "https://ann.substack.com/p/old-title-9137",
    ],
    [
      "a link that is not a link",
      publishedPost({ canonical_url: "p/x" }),
      "old-title-9137",
      "https://ann.substack.com/p/old-title-9137",
    ],
    [
      "a link that is not text",
      publishedPost({ canonical_url: 7 }),
      "old-title-9137",
      "https://ann.substack.com/p/old-title-9137",
    ],
    [
      "a link that is too long",
      publishedPost({ canonical_url: `https://ann.substack.com/${"a".repeat(2000)}` }),
      "old-title-9137",
      "https://ann.substack.com/p/old-title-9137",
    ],
    ["a link and no slug", publishedPost({ slug: undefined }), null, "https://ann.substack.com/p/old-title-9137"],
    ["a slug that is blank and no link", publishedPost({ slug: " \n ", canonical_url: null }), null, null],
    ["a slug that is not text and no link", publishedPost({ slug: 5, canonical_url: undefined }), null, null],
    ["neither", { id: 7 }, null, null],
  ])("%s", async (_name, reply, slug, url) => {
    const fixture = await releaseFixture({ publish: () => reply })
    const { post } = await publishDraft(publishArgs(), fixture.ctx, fixture.call)
    expect(post).toEqual({ id: 7, slug, url })
  })

  test("a slug is one line and cut, and a link made from it is made on the publication's own host", async () => {
    const fixture = await releaseFixture({
      publish: () => publishedPost({ slug: `a\nb${"c".repeat(300)}`, canonical_url: undefined }),
      profile: profileWith([ownMembership({}, MEMBERSHIP)]),
    })
    const { post } = await publishDraft(publishArgs(), fixture.ctx, fixture.call)
    expect(post.slug).toBe(`a b${"c".repeat(197)}`)
    expect(post.url).toBe(`https://letters.example.com/p/${encodeURIComponent(post.slug!)}`)
  })

  test("is the draft's own id, whatever the reply says", async () => {
    const fixture = await releaseFixture({ publish: () => publishedPost({ id: 99 }) })
    expect((await publishDraft(publishArgs(), fixture.ctx, fixture.call)).post.id).toBe(7)
  })
})

describe("a publication that is refused before anything is sent", () => {
  test.each([
    ["a draft that is published", existingDraft({ is_published: true }), "invalid_argument", "published"],
    ["a draft that has changed since it was read", existingDraft({ draft_title: "Edited" }), "stale", "revision"],
    ["a reply that is another draft", existingDraft({ id: 8 }), "upstream_error", "unexpected_reply"],
    ["a reply that is no draft", [], "upstream_error", "unexpected_reply"],
  ])("%s sends nothing, after the draft was read", async (_name, reply, code, reason) => {
    const fixture = await releaseFixture({ draft: () => reply })
    const error = await toolError(publishDraft(publishArgs(), fixture.ctx, fixture.call))
    expect([error.code, error.details?.reason]).toEqual([code, reason])
    expect(fixture.call.requests).toEqual([PROFILE_URL, viewUrl(7)])
    await expectNothingSent(fixture)
  })

  test.each([
    ["scheduled", scheduledDraft()],
    ["no_title", existingDraft({ draft_title: null })],
    ["no_text", existingDraft({ draft_body: JSON.stringify(doc(p())) })],
  ])("a draft that is %s sends nothing, and Substack's checks are not asked", async (reason, reply) => {
    const fixture = await releaseFixture({ draft: () => reply })
    const error = await toolError(
      publishDraft(publishArgs({ revision: draftRevision(reply) }), fixture.ctx, fixture.call),
    )
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason })
    expect(fixture.call.requests).toEqual([PROFILE_URL, viewUrl(7)])
    await expectNothingSent(fixture)
  })

  test.each([[true], [false]])(
    "a check that names an error (send_email %p) sends nothing, and names the identifiers",
    async (sendEmail) => {
      const fixture = await releaseFixture({
        prepublish: () => prepublishReply({ errors: [{ identifier: "missing_title", note: "ignored" }, "no_subject"] }),
      })
      const error = await toolError(publishDraft(publishArgs({ send_email: sendEmail }), fixture.ctx, fixture.call))
      expect(error.code).toBe("invalid_argument")
      expect(error.details).toEqual({ reason: "prepublish", errors: ["missing_title", "no_subject"] })
      expect(error.message).toContain("`substack_draft_read` `prepublish`")
      expect(fixture.call.requests).toEqual(PUBLISH_READS)
      await expectNothingSent(fixture)
    },
  )

  test("names at most ten errors, in the order Substack gave them", async () => {
    const errors = Array.from({ length: 15 }, (_, n) => ({ identifier: `error_${n}` }))
    const fixture = await releaseFixture({ prepublish: () => prepublishReply({ errors }) })
    const error = await toolError(publishDraft(publishArgs(), fixture.ctx, fixture.call))
    expect(error.details?.errors).toEqual(errors.slice(0, 10).map(({ identifier }) => identifier))
    await expectNothingSent(fixture)
  })

  test.each([[[]], [null], ["ok"]])(
    "checks that are not an object (%p) fail as upstream_error and send nothing",
    async (reply) => {
      const fixture = await releaseFixture({ prepublish: () => reply })
      const error = await toolError(publishDraft(publishArgs(), fixture.ctx, fixture.call))
      expect(error.code).toBe("upstream_error")
      expect(error.details).toEqual({ reason: "unexpected_reply" })
      await expectNothingSent(fixture)
    },
  )

  test.each([
    ["a revision that is malformed", { revision: "xyz" }],
    ["a draft that is no id", { draft: "abc" }],
  ])("%s refuses before the call is made", async (_name, parts) => {
    const fixture = await releaseFixture()
    const error = await toolError(publishDraft(publishArgs(parts), fixture.ctx, fixture.call))
    expect(error.code).toBe("invalid_argument")
    expect(fixture.call.calls).toEqual([])
  })
})
