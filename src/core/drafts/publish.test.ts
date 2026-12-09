import { afterEach, describe, expect, test } from "bun:test"
import { PROJECT } from "../../project"
import { ToolError } from "../errors"
import { isPersonOnly } from "../grant/guard"
import { writeTargets } from "../targets"
import { annotations, invoke, REQUIRES_USER_INTERACTION, selectTools, toolMeta } from "../tool"
import { cleanUpCreate } from "./create.testing"
import { MAX_REVISION_LENGTH } from "./update-schemas"
import { gatePublish } from "./publish-plan"
import { substackDraftPublish } from "./publish"
import { draftPublishInput, draftPublishOutput } from "./publish-schemas"
import { publishArgs, releaseFixture } from "./release.testing"
import { OLD_REVISION } from "./update.testing"

afterEach(cleanUpCreate)

const TOOLSETS = { names: PROJECT.toolsets, defaults: PROJECT.defaultToolsets }

describe("substack_draft_publish", () => {
  test("is an administrative tool of the publishing toolset, on by default and left out by read_only", () => {
    expect(substackDraftPublish.id).toBe("substack_draft_publish")
    expect(substackDraftPublish.title).toBe("Publish a Substack draft")
    expect(substackDraftPublish.toolset).toBe("publishing")
    expect(substackDraftPublish.class).toBe("administrative")
    expect(annotations(substackDraftPublish)).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    })
    expect(toolMeta(substackDraftPublish)).toEqual({ [REQUIRES_USER_INTERACTION]: true })
    expect(selectTools([substackDraftPublish], {}, TOOLSETS)).toEqual([substackDraftPublish])
    expect(selectTools([substackDraftPublish], { read_only: true }, TOOLSETS)).toEqual([])
  })

  test("states its intent without a value", () => {
    expect(substackDraftPublish.intent).toBe("About to publish a Substack draft")
  })

  test("its description says it is public at once and cannot be undone, what it refuses, what it shows and what `uncertain` means", () => {
    const { description } = substackDraftPublish
    for (const word of [
      "admin of",
      "public at once",
      "cannot be undone",
      "`revision`",
      "`substack_draft_read` `view`",
      "`prepublish`",
      "`stale`",
      "`send_email` is required",
      "the person's to decide, never yours",
      "cannot be recalled",
      "`published`",
      "`scheduled`",
      "`substack_draft_unschedule`",
      "`no_title`",
      "`no_text`",
      "`details.errors`",
      "whose outcome is unknown",
      "asked every time",
      "`uncertain`",
      "`substack_publication_read` `published`",
      "never publish it again before a person has looked",
      "daily cap",
    ]) {
      expect(description).toContain(word)
    }
  })

  test("its result holds the account, the publication, the post, whether an email was asked for and a note", () => {
    expect(Object.keys(draftPublishOutput.shape)).toEqual(["account", "publication", "post", "email_requested", "note"])
  })

  test("takes the draft, the revision and send_email, which has no default", () => {
    const { properties, required } = draftPublishInput.toJSONSchema()
    expect(required).toEqual(["draft", "revision", "send_email"])
    expect(Object.keys(properties ?? {})).toEqual(["account", "publication", "draft", "revision", "send_email"])
    expect(properties?.send_email).toMatchObject({ type: "boolean" })
    expect(properties?.send_email).not.toHaveProperty("default")
  })

  test("gates a call by what its arguments alone decide", () => {
    expect(substackDraftPublish.gate).toBe(gatePublish)
  })

  test("writes to `*`, which no harness stores, and reads nothing to say so", async () => {
    const { ctx, call } = await releaseFixture()
    expect(await writeTargets(substackDraftPublish, publishArgs(), ctx)).toEqual(["*"])
    expect(call.calls).toEqual([])
  })

  test("declares the bounds `email` and `unsettled`, and can be granted: it is not person-only", () => {
    expect(substackDraftPublish.bounds).toEqual({
      email: { kind: "allow", description: expect.any(String) },
      unsettled: { kind: "max", description: expect.any(String) },
    })
    expect(substackDraftPublish.measure).toBeFunction()
    expect(isPersonOnly(substackDraftPublish)).toBe(false)
  })
})

describe("the arguments of substack_draft_publish", () => {
  const base = { draft: "7", revision: OLD_REVISION, send_email: true }

  test.each([
    ["send_email left out", { send_email: undefined }],
    ["send_email that is text", { send_email: "true" }],
    ["send_email that is a number", { send_email: 1 }],
    ["send_email that is null", { send_email: null }],
    ["an unknown argument", { surprise: 1 }],
    ["an unknown argument that sounds right", { schedule: true }],
    ["a revision past its limit", { revision: "a".repeat(MAX_REVISION_LENGTH + 1) }],
    ["a draft that is too long", { draft: "1".repeat(21) }],
    ["a draft that is a number", { draft: 7 }],
    ["no draft", { draft: undefined }],
    ["no revision", { revision: undefined }],
  ])("refuse %s through invoke as invalid_argument, before anything is asked of Substack", async (_name, parts) => {
    const { ctx, call } = await releaseFixture()
    const error = await invoke(substackDraftPublish, { ...base, ...parts }, ctx).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ToolError)
    expect((error as ToolError).code).toBe("invalid_argument")
    expect(call.calls).toEqual([])
  })

  test.each([
    ["a revision of the wrong form", { revision: "xyz" }],
    ["a draft that is no id", { draft: "abc" }],
    ["a draft of 0", { draft: "0" }],
  ])("refuse %s as invalid_argument through invoke, from the gate and without a request", async (_name, parts) => {
    const { ctx } = await releaseFixture()
    await expect(invoke(substackDraftPublish, { ...base, ...parts }, ctx)).rejects.toMatchObject({
      code: "invalid_argument",
    })
  })

  test.each([[true], [false]])("accept send_email %p, with an account and a publication", (sendEmail) => {
    expect(
      draftPublishInput.safeParse({
        ...base,
        send_email: sendEmail,
        account: "default",
        publication: "ann.substack.com",
      }).success,
    ).toBe(true)
  })
})
