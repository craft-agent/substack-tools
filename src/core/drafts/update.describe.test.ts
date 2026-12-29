import { afterEach, describe, expect, test } from "bun:test"
import { wholeCallDescription } from "../describe"
import { nodeMarker } from "../document/marker"
import { pngBytes, sha256 } from "../images/images.testing"
import { imagesDigest } from "../images/summarize"
import { PROFILE_URL } from "../substack/client"
import { ownMembership, profileWith } from "../substack/own-publication.testing"
import type { ToolContext } from "../tool"
import { BUTTON, cleanUpCreate } from "./create.testing"
import { viewUrl } from "./drafts.testing"
import { draftRevision } from "./revision"
import { describeUpdate } from "./update-facts"
import { resolveUpdate } from "./update-resolve"
import { draftUpdateInput, type DraftUpdateInput } from "./update-schemas"
import {
  existingDraft,
  OLD_MARKDOWN,
  OLD_REVISION,
  OLD_TITLE,
  scheduledDraft,
  updateArgs,
  updateFixture,
  type UpdateFixture,
} from "./update.testing"

afterEach(cleanUpCreate)

const PUBLICATION_FACT = { label: "Publication", value: "Ann's Letter (ann.substack.com)" }
const PRIVATE_EFFECT = { label: "Effect", value: { text: "The draft stays private; nothing is published or emailed" } }
const DRAFT_FACT = {
  label: "Draft",
  value: { text: "{title} (id {id})", values: { title: OLD_TITLE, id: 7 } },
}
const RELEASE = "Scheduled for {when}; its release goes out with this change"
const WHEN = "2026-12-20T08:00:00.000Z"

/** The description of `args` as an entry point asks for it, resolved against the fixture's call. */
function described(args: DraftUpdateInput, fixture: UpdateFixture) {
  const spec = {
    input: draftUpdateInput,
    describe: async (parsed: DraftUpdateInput, ctx: ToolContext) =>
      describeUpdate(await resolveUpdate(parsed, ctx, fixture.call)),
  }
  return wholeCallDescription(spec, args, fixture.ctx)
}

/** The describer's own answer to `args`, which rejects for a call it refuses. */
async function refusalOf(args: DraftUpdateInput, fixture: UpdateFixture) {
  return describeUpdate(await resolveUpdate(args, fixture.ctx, fixture.call))
}

describe("the description of a change to a draft", () => {
  test("a title-only change shows the publication, that the draft stays private, the draft and the title", async () => {
    const fixture = await updateFixture()
    const description = await described(updateArgs({ title: " New title " }), fixture)
    expect(description?.headline).toBeUndefined()
    expect(description?.facts).toEqual([
      PUBLICATION_FACT,
      PRIVATE_EFFECT,
      DRAFT_FACT,
      { label: "Title", value: "New title" },
    ])
    expect(description?.text).toBeUndefined()
    expect(description?.pins).toEqual({
      account: "7",
      publication: "99",
      revision: OLD_REVISION,
      images: imagesDigest([]),
    })
  })

  test("a change of every field but the body shows the subtitle, the audience and no text", async () => {
    const fixture = await updateFixture()
    const description = await described(updateArgs({ subtitle: " Sub ", audience: "only_paid" }), fixture)
    expect(description?.facts.map(({ label }) => label)).toEqual([
      "Publication",
      "Effect",
      "Draft",
      "Title",
      "Subtitle",
      "Audience",
    ])
    expect(description?.facts.slice(4)).toEqual([
      { label: "Subtitle", value: "Sub" },
      { label: "Audience", value: "only_paid" },
    ])
    expect(description?.text).toBeUndefined()
  })

  test("a cleared subtitle says so in the tool's own words", async () => {
    const fixture = await updateFixture()
    for (const subtitle of ["", " \n "]) {
      const description = await described(updateArgs({ title: undefined, subtitle }), fixture)
      expect(description?.facts.slice(3)).toEqual([{ label: "Subtitle", value: { text: "(none)" } }])
    }
  })

  test("a draft without a title is shown as untitled, with its id", async () => {
    const reply = existingDraft({ draft_title: null })
    const fixture = await updateFixture({ draft: () => reply })
    const description = await described(updateArgs({ revision: draftRevision(reply) }), fixture)
    expect(description?.facts[2]).toEqual({
      label: "Draft",
      value: { text: "(untitled) (id {id})", values: { id: 7 } },
    })
  })

  test("a new body with an image and nodes it lets go shows what is at stake before the body", async () => {
    const fixture = await updateFixture()
    const { tree } = fixture
    const path = await tree.put(tree.allowed, "a.png", pngBytes(3, 4))
    const markdown = `New first.\n\n![a](${path})\n\n${nodeMarker({ type: "paywall" })}\n`
    const description = await described(updateArgs({ markdown, replace_unsupported: true }), fixture)
    expect(description?.facts).toEqual([
      PUBLICATION_FACT,
      PRIVATE_EFFECT,
      DRAFT_FACT,
      { label: "Title", value: "New title 4821" },
      {
        label: "Body",
        value: { text: "replaced, {characters} characters", values: { characters: Array.from(markdown).length } },
      },
      { label: "Dropped", value: { text: "{count} node: {types}", values: { count: 1, types: "button" } } },
      { label: "Added", value: { text: "{count} node: {types}", values: { count: 1, types: "paywall" } } },
      {
        label: "Image",
        value: { text: "{name} ({bytes} bytes)", values: { name: "a.png", bytes: pngBytes(3, 4).length } },
      },
    ])
    expect(description?.text).toEqual({ label: "Body", body: markdown })
    expect(description?.pins).toEqual({
      account: "7",
      publication: "99",
      revision: OLD_REVISION,
      images: imagesDigest([{ sha256: sha256(pngBytes(3, 4)) }]),
    })
  })

  test("counts several dropped nodes in the plural, and one character in the singular", async () => {
    const twice = existingDraft({
      draft_body: JSON.stringify({ type: "doc", content: [BUTTON, BUTTON, { type: "paywall" }] }),
    })
    const fixture = await updateFixture({ draft: () => twice })
    const description = await described(
      updateArgs({ revision: draftRevision(twice), title: undefined, markdown: "x", replace_unsupported: true }),
      fixture,
    )
    expect(description?.facts.slice(3)).toEqual([
      { label: "Body", value: { text: "replaced, {characters} character", values: { characters: 1 } } },
      {
        label: "Dropped",
        value: { text: "{count} nodes: {types}", values: { count: 3, types: "button, button, paywall" } },
      },
    ])
  })

  test("a body that keeps every node shows neither Dropped nor Added", async () => {
    const fixture = await updateFixture()
    const description = await described(updateArgs({ title: undefined, markdown: OLD_MARKDOWN }), fixture)
    expect(description?.facts.map(({ label }) => label)).toEqual(["Publication", "Effect", "Draft", "Body"])
  })

  test.each([
    [true, `${RELEASE}, and emails subscribers`],
    [false, `${RELEASE}, without an email`],
    [null, RELEASE],
  ])("a scheduled draft shows when its release goes out, with the email setting %p", async (email, text) => {
    const reply = scheduledDraft(WHEN, { should_send_email: email })
    const fixture = await updateFixture({ draft: () => reply })
    const description = await described(updateArgs({ revision: draftRevision(reply) }), fixture)
    expect(description?.facts[1]).toEqual({ label: "Effect", value: { text, values: { when: WHEN } } })
    expect(description?.pins?.revision).toBe(draftRevision(reply))
  })

  test("a publication without a name shows its host alone", async () => {
    const profile = profileWith([ownMembership({}, { name: null })])
    const fixture = await updateFixture({ profile })
    const description = await described(updateArgs(), fixture)
    expect(description?.facts[0]).toEqual({ label: "Publication", value: "ann.substack.com" })
  })

  test("gives the same description for the same state, and reads the account and the draft once each time", async () => {
    const fixture = await updateFixture()
    const first = await described(updateArgs(), fixture)
    const second = await described(updateArgs(), fixture)
    expect(second).toEqual(first)
    expect(fixture.call.calls).toEqual([
      { account: undefined, kind: "read" },
      { account: undefined, kind: "read" },
    ])
    expect(fixture.call.requests).toEqual([PROFILE_URL, viewUrl(7), PROFILE_URL, viewUrl(7)])
  })

  test("a changed image byte changes the images pin and nothing the prompt shows", async () => {
    const fixture = await updateFixture()
    const path = await fixture.tree.put(fixture.tree.allowed, "a.png", pngBytes(3, 4))
    const args = updateArgs({ markdown: `${OLD_MARKDOWN}\n![a](${path})\n` })
    const before = await described(args, fixture)
    const changed = pngBytes(3, 4)
    changed[changed.length - 1] ^= 0xff
    await fixture.tree.put(fixture.tree.allowed, "a.png", changed)
    const after = await described(args, fixture)
    expect(after?.facts).toEqual(before?.facts)
    expect(after?.pins?.images).not.toBe(before?.pins?.images)
    expect({ ...after?.pins, images: "" }).toEqual({ ...before?.pins, images: "" })
  })

  test.each([
    ["a published draft", "invalid_argument", existingDraft({ is_published: true }), undefined],
    [
      "a draft that has changed since it was read",
      "stale",
      existingDraft({ draft_subtitle: "Edited" }),
      draftRevision(existingDraft()),
    ],
    [
      "a body that would lose a node",
      "invalid_argument",
      existingDraft({ draft_body: JSON.stringify({ type: "doc", content: [BUTTON] }) }),
      undefined,
    ],
  ])("%s is refused with %s", async (_name, code, reply, revision) => {
    const fixture = await updateFixture({ draft: () => reply })
    const args = updateArgs({ revision: revision ?? draftRevision(reply), markdown: "Gone." })
    await expect(refusalOf(args, fixture)).rejects.toMatchObject({ code })
  })

  test("a call whose image is refused is refused with invalid_argument", async () => {
    const fixture = await updateFixture()
    const path = await fixture.tree.put(fixture.tree.outside, "a.png", pngBytes(3, 4))
    await expect(refusalOf(updateArgs({ markdown: `![a](${path})` }), fixture)).rejects.toMatchObject({
      code: "invalid_argument",
    })
  })
})
