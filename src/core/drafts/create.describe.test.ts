import { afterEach, describe, expect, test } from "bun:test"
import { writeFile } from "node:fs/promises"
import { wholeCallDescription } from "../describe"
import { ToolError } from "../errors"
import { imagesDigest } from "../images/summarize"
import { sha256, pngBytes } from "../images/images.testing"
import { nodeMarker } from "../document/marker"
import { PROFILE_URL } from "../substack/client"
import { ownCall, ownProfile, ownMembership, profileWith } from "../substack/own-publication.testing"
import { writeTargets } from "../targets"
import { describeCreate } from "./write-facts"
import { createTargets, resolveCreate } from "./create-resolve"
import { BODY, BUTTON, TITLE, cleanUpCreate, createArgs, createFixture, createContext } from "./create.testing"
import type { ToolContext } from "../tool"
import { draftCreateInput, type DraftCreateInput } from "./write-schemas"

afterEach(cleanUpCreate)

describe("the targets of a draft", () => {
  test("a call without images writes to its publication, under the label the call resolved to", async () => {
    const { ctx } = await createFixture()
    const call = ownCall(() => ({}), ownProfile(), "work")
    expect(await createTargets(createArgs(), ctx, call)).toEqual(["work/ann.substack.com"])
  })

  test("a call with a local image writes to `*`, and asks nothing of Substack", async () => {
    const { ctx, call } = await createFixture()
    expect(await createTargets(createArgs({ markdown: "![a](/tmp/a.png)" }), ctx, call)).toEqual(["*"])
    expect(call.calls).toEqual([])
  })

  test("an image at a URL is no local image", async () => {
    const { ctx, call } = await createFixture()
    expect(await createTargets(createArgs({ markdown: "![a](https://example.com/a.png)" }), ctx, call)).toEqual([
      "default/ann.substack.com",
    ])
  })

  test("a resolution that fails gives `*` through writeTargets", async () => {
    const { ctx } = await createFixture()
    const failing = ownCall(() => ({}), profileWith([ownMembership({ role: "writer" })]))
    const spec = {
      input: draftCreateInput,
      targets: (args: DraftCreateInput, context: ToolContext) => createTargets(args, context, failing),
    }
    expect(await writeTargets(spec, { title: TITLE, markdown: BODY }, ctx)).toEqual(["*"])
    expect(failing.requests).toEqual([PROFILE_URL])
  })
})

describe("the description of a draft", () => {
  /** A fixture whose tree holds `a.png` and `b.png`, and the Markdown naming them with a button and a body. */
  async function withImages() {
    const fixture = await createFixture()
    const { tree } = fixture
    const a = await tree.put(tree.allowed, "a.png", pngBytes(3, 4))
    const b = await tree.put(tree.allowed, "b.png", pngBytes(5, 6))
    const markdown = `![a](${a})\n\n![b](${b})\n\n![again](${a})\n\n${nodeMarker(BUTTON)}\n\nA body.`
    return { ...fixture, a, b, markdown }
  }

  /** The description of `args` as an entry point asks for it, resolved against `call`. */
  async function described(args: ReturnType<typeof createArgs>, fixture: Awaited<ReturnType<typeof createFixture>>) {
    const spec = {
      input: draftCreateInput,
      describe: async (parsed: typeof args, ctx: typeof fixture.ctx) =>
        describeCreate(parsed, await resolveCreate(parsed, ctx, fixture.call)),
    }
    return wholeCallDescription(spec, args, fixture.ctx)
  }

  /** The describer's own answer to `args`, which rejects for a call it refuses. */
  async function refusalOf(args: ReturnType<typeof createArgs>, fixture: Awaited<ReturnType<typeof createFixture>>) {
    return describeCreate(args, await resolveCreate(args, fixture.ctx, fixture.call))
  }

  test("shows what is at stake first: the publication, the effect, the title, the subtitle, the audience, the body, what is carried whole and each image", async () => {
    const fixture = await withImages()
    const { markdown } = fixture
    const args = createArgs({ title: ` ${TITLE} `, subtitle: " Sub ", audience: "only_paid", markdown })
    const description = await described(args, fixture)
    expect(description?.headline).toBeUndefined()
    expect(description?.facts).toEqual([
      { label: "Publication", value: "Ann's Letter (ann.substack.com)" },
      { label: "Effect", value: { text: "Private draft; nothing is published or emailed" } },
      { label: "Title", value: TITLE },
      { label: "Subtitle", value: "Sub" },
      { label: "Audience", value: "only_paid" },
      {
        label: "Body",
        value: { text: "{characters} characters", values: { characters: Array.from(markdown).length } },
      },
      {
        label: "Carried whole",
        value: { text: "{count} node: {types}", values: { count: 1, types: "button" } },
      },
      {
        label: "Image",
        value: { text: "{name} ({bytes} bytes)", values: { name: "a.png", bytes: pngBytes(3, 4).length } },
      },
      {
        label: "Image",
        value: { text: "{name} ({bytes} bytes)", values: { name: "b.png", bytes: pngBytes(5, 6).length } },
      },
    ])
    expect(description?.text).toEqual({ label: "Body", body: markdown })
    expect(description?.pins).toEqual({
      account: "7",
      publication: "99",
      images: imagesDigest([{ sha256: sha256(pngBytes(3, 4)) }, { sha256: sha256(pngBytes(5, 6)) }]),
    })
  })

  test("the smallest call shows no subtitle, no node and no image, and the audience it will get", async () => {
    const fixture = await createFixture()
    const description = await described(createArgs({ markdown: "x" }), fixture)
    expect(description?.facts).toEqual([
      { label: "Publication", value: "Ann's Letter (ann.substack.com)" },
      { label: "Effect", value: { text: "Private draft; nothing is published or emailed" } },
      { label: "Title", value: TITLE },
      { label: "Audience", value: "everyone" },
      { label: "Body", value: { text: "{characters} character", values: { characters: 1 } } },
    ])
    expect(description?.text).toEqual({ label: "Body", body: "x" })
    expect(description?.pins).toEqual({ account: "7", publication: "99", images: imagesDigest([]) })
  })

  test("shows the host alone for a publication without a name, and counts code points", async () => {
    const profile = profileWith([ownMembership({}, { name: null })])
    const fixture = await createFixture({ profile })
    const description = await described(createArgs({ markdown: "😀😀" }), fixture)
    expect(description?.facts[0]).toEqual({ label: "Publication", value: "ann.substack.com" })
    expect(description?.facts.find((fact) => fact.label === "Body")?.value).toEqual({
      text: "{characters} characters",
      values: { characters: 2 },
    })
  })

  test("gives the same description for the same state, and reads once as a read of the account", async () => {
    const fixture = await withImages()
    const args = createArgs({ markdown: fixture.markdown })
    const first = await described(args, fixture)
    const second = await described(args, fixture)
    expect(second).toEqual(first)
    expect(fixture.call.calls).toEqual([
      { account: undefined, kind: "read" },
      { account: undefined, kind: "read" },
    ])
    expect(fixture.call.requests).toEqual([PROFILE_URL, PROFILE_URL])
  })

  test("a changed image byte changes the images pin and nothing the prompt shows", async () => {
    const fixture = await withImages()
    const args = createArgs({ markdown: fixture.markdown })
    const before = await described(args, fixture)
    const changed = pngBytes(3, 4)
    changed[changed.length - 1] ^= 0xff
    await writeFile(fixture.a, changed)
    const after = await described(args, fixture)
    expect(after?.facts).toEqual(before?.facts)
    expect(after?.pins?.images).not.toBe(before?.pins?.images)
    expect({ ...after?.pins, images: "" }).toEqual({ ...before?.pins, images: "" })
  })

  test("a call whose image is refused is refused with invalid_argument", async () => {
    const fixture = await createFixture()
    const path = await fixture.tree.put(fixture.tree.outside, "a.png", pngBytes(3, 4))
    await expect(refusalOf(createArgs({ markdown: `![a](${path})` }), fixture)).rejects.toMatchObject({
      code: "invalid_argument",
    })
  })

  test("a failing resolution is refused with not_found, and the ToolError reaches the entry point as it is", async () => {
    const fixture = await createFixture({ profile: profileWith([]) })
    const error = await refusalOf(createArgs(), fixture).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ToolError)
    expect(error).toMatchObject({ code: "not_found" })
  })
})

describe("the resolution shared by the targets and the description", () => {
  test("an overlapping targets and description make one paced read, each with its own copy of the arguments", async () => {
    const { ctx, call } = await createFixture()
    const [targets, resolved] = await Promise.all([
      createTargets(createArgs(), ctx, call),
      resolveCreate(createArgs(), ctx, call),
    ])
    expect(targets).toEqual(["default/ann.substack.com"])
    expect(resolved.own.subdomain).toBe("ann")
    expect(call.calls).toEqual([{ account: undefined, kind: "read" }])
    expect(call.requests).toEqual([PROFILE_URL])
  })

  test("resolutions one after the other make a read each", async () => {
    const { ctx, call } = await createFixture()
    await createTargets(createArgs(), ctx, call)
    await resolveCreate(createArgs(), ctx, call)
    expect(call.calls).toHaveLength(2)
  })

  test("a failed resolution is shared while it runs and forgotten after it", async () => {
    const fixture = await createFixture({ profile: profileWith([]) })
    const { ctx, call } = fixture
    const settled = await Promise.allSettled([
      resolveCreate(createArgs(), ctx, call),
      resolveCreate(createArgs(), ctx, call),
    ])
    expect(settled.map(({ status }) => status)).toEqual(["rejected", "rejected"])
    expect(call.calls).toHaveLength(1)
    await resolveCreate(createArgs(), ctx, call).catch(() => undefined)
    expect(call.calls).toHaveLength(2)
  })

  test("calls that differ in their arguments or their working directory are not shared", async () => {
    const { ctx, call, tree } = await createFixture()
    await Promise.all([
      resolveCreate(createArgs(), ctx, call),
      resolveCreate(createArgs({ title: "Another" }), ctx, call),
      resolveCreate(createArgs(), createContext(tree, { cwd: tree.outside }), call),
    ])
    expect(call.calls).toHaveLength(3)
  })

  test("the order of the arguments' keys does not tell calls apart", async () => {
    const { ctx, call } = await createFixture()
    await Promise.all([
      resolveCreate({ title: TITLE, markdown: BODY }, ctx, call),
      resolveCreate({ markdown: BODY, title: TITLE }, ctx, call),
    ])
    expect(call.calls).toHaveLength(1)
  })
})
