import { afterEach, describe, expect, test } from "bun:test"
import { PROJECT } from "../../project"
import { ToolError } from "../errors"
import { annotations, invoke, selectTools } from "../tool"
import { cleanUpCreate } from "./create.testing"
import { substackDraftUpdate } from "./update"
import { gateUpdate } from "./update-plan"
import { draftUpdateInput, draftUpdateOutput, MAX_REVISION_LENGTH } from "./update-schemas"
import { OLD_REVISION, updateFixture } from "./update.testing"
import { MAX_MARKDOWN_LENGTH, MAX_SUBTITLE_LENGTH, MAX_TITLE_LENGTH } from "./write-schemas"

afterEach(cleanUpCreate)

const TOOLSETS = { names: PROJECT.toolsets, defaults: PROJECT.defaultToolsets }

describe("substack_draft_update", () => {
  test("is an overwrite tool of the publishing toolset, on by default and left out by read_only", () => {
    expect(substackDraftUpdate.id).toBe("substack_draft_update")
    expect(substackDraftUpdate.title).toBe("Change a Substack draft")
    expect(substackDraftUpdate.toolset).toBe("publishing")
    expect(annotations(substackDraftUpdate)).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: true,
    })
    expect(selectTools([substackDraftUpdate], {}, TOOLSETS)).toEqual([substackDraftUpdate])
    expect(selectTools([substackDraftUpdate], { read_only: true }, TOOLSETS)).toEqual([])
  })

  test("states its intent without a value", () => {
    expect(substackDraftUpdate.intent).toBe("About to change a Substack draft")
  })

  test("its description says what it changes, what it refuses, what it shows and what `uncertain` means", () => {
    const { description } = substackDraftUpdate
    for (const word of [
      "admin of",
      "`revision`",
      "`substack_draft_read` `view`",
      "`stale`",
      "Only the fields given change",
      "blank clears it",
      "280",
      "400",
      "200,000",
      "replaces the whole old one",
      "`<!-- substack-node:v1 … -->`",
      "`<!-- substack-attrs:v1 … -->`",
      "`kept_nodes_changed`",
      "`replace_unsupported: true`",
      "`details.unconverted`",
      "A published post is refused",
      "its release goes out with the change",
      "`upload_dirs`",
      "asked every time",
      "`uncertain`",
      "never change it again before a person has looked",
      "daily cap",
    ]) {
      expect(description).toContain(word)
    }
  })

  test("its result holds the account, the publication, the draft, the images and a note", () => {
    expect(Object.keys(draftUpdateOutput.shape)).toEqual(["account", "publication", "draft", "images", "note"])
  })

  test("takes its markdown optionally, in the order of the create's arguments", () => {
    const { properties, required } = draftUpdateInput.toJSONSchema()
    expect(properties?.markdown).toMatchObject({ type: "string", maxLength: MAX_MARKDOWN_LENGTH })
    expect(required).toEqual(["draft", "revision"])
    expect(Object.keys(properties ?? {})).toEqual([
      "account",
      "publication",
      "draft",
      "revision",
      "title",
      "subtitle",
      "markdown",
      "audience",
      "replace_unsupported",
    ])
  })

  test("gates a call by what its arguments alone decide", () => {
    expect(substackDraftUpdate.gate).toBe(gateUpdate)
  })
})

describe("the arguments of substack_draft_update", () => {
  const base = { draft: "7", revision: OLD_REVISION }

  test.each([
    ["a title past its limit", { title: "t".repeat(MAX_TITLE_LENGTH + 1) }],
    ["a subtitle past its limit", { subtitle: "s".repeat(MAX_SUBTITLE_LENGTH + 1) }],
    ["a body past its limit", { markdown: "m".repeat(MAX_MARKDOWN_LENGTH + 1) }],
    ["an unknown audience", { audience: "friends" }],
    ["an unknown argument", { surprise: 1 }],
    ["a revision past its limit", { revision: "a".repeat(MAX_REVISION_LENGTH + 1) }],
    ["a draft that is too long", { draft: "1".repeat(21) }],
    ["a draft that is a number", { draft: 7 }],
    ["no draft", { draft: undefined }],
    ["no revision", { revision: undefined }],
    ["replace_unsupported that is not a boolean", { markdown: "x", replace_unsupported: "yes" }],
  ])("refuse %s through invoke, before anything is asked of Substack", async (_name, parts) => {
    const { ctx, call } = await updateFixture()
    const error = await invoke(substackDraftUpdate, { title: "T", ...base, ...parts }, ctx).catch(
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(ToolError)
    expect((error as ToolError).code).toBe("invalid_argument")
    expect(call.calls).toEqual([])
  })

  test.each([
    ["no field", { title: undefined }],
    ["a blank title", { title: "  \n\t " }],
    ["a revision of the wrong form", { revision: "xyz" }],
    ["replace_unsupported without a body", { replace_unsupported: true }],
  ])("refuse %s as invalid_argument through invoke, without a request", async (_name, parts) => {
    const { ctx } = await updateFixture()
    await expect(invoke(substackDraftUpdate, { title: "T", ...base, ...parts }, ctx)).rejects.toMatchObject({
      code: "invalid_argument",
    })
  })
})
