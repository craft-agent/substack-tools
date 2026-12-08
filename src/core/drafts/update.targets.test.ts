import { afterEach, describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { PROFILE_URL } from "../substack/client"
import { ownCall, ownProfile } from "../substack/own-publication.testing"
import { writeTargets } from "../targets"
import type { ToolContext } from "../tool"
import { cleanUpCreate, createContext } from "./create.testing"
import { viewUrl } from "./drafts.testing"
import { draftRevision } from "./revision"
import { resolveUpdate, updateTargets } from "./update-resolve"
import { draftUpdateInput, type DraftUpdateInput } from "./update-schemas"
import { existingDraft, OLD_MARKDOWN, scheduledDraft, updateArgs, updateFixture } from "./update.testing"

afterEach(cleanUpCreate)

describe("the targets of a change to a draft", () => {
  test("a title-only change of a draft that is not scheduled writes to its publication, under the label the call resolved to", async () => {
    const { ctx } = await updateFixture()
    const call = ownCall(() => existingDraft(), ownProfile(), "work")
    expect(await updateTargets(updateArgs(), ctx, call)).toEqual(["work/ann.substack.com"])
    expect(call.requests).toEqual([PROFILE_URL, viewUrl(7)])
  })

  test.each([
    ["the subtitle", { title: undefined, subtitle: "S" }],
    ["the audience", { title: undefined, audience: "only_paid" }],
    ["all three", { subtitle: "S", audience: "founding" }],
  ])("a change of %s without a body writes to the publication", async (_name, parts) => {
    const { ctx, call } = await updateFixture()
    expect(await updateTargets(updateArgs(parts), ctx, call)).toEqual(["default/ann.substack.com"])
  })

  test("a new body writes to `*`, and no read is made for that answer", async () => {
    const { ctx, call } = await updateFixture()
    expect(await updateTargets(updateArgs({ markdown: OLD_MARKDOWN }), ctx, call)).toEqual(["*"])
    expect(call.calls).toEqual([])
    expect(call.requests).toEqual([])
  })

  test("a scheduled draft writes to `*`, whatever the change", async () => {
    const reply = scheduledDraft()
    const { ctx, call } = await updateFixture({ draft: () => reply })
    expect(await updateTargets(updateArgs({ revision: draftRevision(reply) }), ctx, call)).toEqual(["*"])
  })

  test.each([
    ["a published draft", existingDraft({ is_published: true })],
    ["a draft that has changed", existingDraft({ draft_title: "Edited" })],
    ["a reply that is no draft", { id: 8 }],
  ])("%s gives `*` through writeTargets, after the one read", async (_name, reply) => {
    const { ctx, call } = await updateFixture({ draft: () => reply })
    const spec = {
      input: draftUpdateInput,
      targets: (args: DraftUpdateInput, context: ToolContext) => updateTargets(args, context, call),
    }
    expect(await writeTargets(spec, { draft: "7", revision: updateArgs().revision, title: "T" }, ctx)).toEqual(["*"])
    expect(call.requests).toEqual([PROFILE_URL, viewUrl(7)])
  })
})

describe("the resolution shared by the targets and the description", () => {
  test("an overlapping targets and resolution make one paced read, each with its own copy of the arguments", async () => {
    const { ctx, call } = await updateFixture()
    const [targets, resolved] = await Promise.all([
      updateTargets(updateArgs(), ctx, call),
      resolveUpdate(updateArgs(), ctx, call),
    ])
    expect(targets).toEqual(["default/ann.substack.com"])
    expect(resolved.change.current.id).toBe(7)
    expect(call.calls).toEqual([{ account: undefined, kind: "read" }])
    expect(call.requests).toEqual([PROFILE_URL, viewUrl(7)])
  })

  test("resolutions one after the other make a read each", async () => {
    const { ctx, call } = await updateFixture()
    await updateTargets(updateArgs(), ctx, call)
    await resolveUpdate(updateArgs(), ctx, call)
    expect(call.calls).toHaveLength(2)
  })

  test("a failed resolution is shared while it runs and forgotten after it", async () => {
    const { ctx, call } = await updateFixture({ draft: () => existingDraft({ is_published: true }) })
    const settled = await Promise.allSettled([
      resolveUpdate(updateArgs(), ctx, call),
      resolveUpdate(updateArgs(), ctx, call),
    ])
    expect(settled.map(({ status }) => status)).toEqual(["rejected", "rejected"])
    expect((settled[0] as PromiseRejectedResult).reason).toBeInstanceOf(ToolError)
    expect(call.calls).toHaveLength(1)
    await resolveUpdate(updateArgs(), ctx, call).catch(() => undefined)
    expect(call.calls).toHaveLength(2)
  })

  test("calls that differ in their arguments or their working directory are not shared", async () => {
    const { ctx, call, tree } = await updateFixture()
    await Promise.all([
      resolveUpdate(updateArgs(), ctx, call),
      resolveUpdate(updateArgs({ title: "Another" }), ctx, call),
      resolveUpdate(updateArgs(), createContext(tree, { cwd: tree.outside }), call),
    ])
    expect(call.calls).toHaveLength(3)
  })

  test("the order of the arguments' keys does not tell calls apart", async () => {
    const { ctx, call } = await updateFixture()
    const args = updateArgs()
    await Promise.all([
      resolveUpdate(args, ctx, call),
      resolveUpdate({ title: args.title, revision: args.revision, draft: args.draft }, ctx, call),
    ])
    expect(call.calls).toHaveLength(1)
  })
})
