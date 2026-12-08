import { afterEach, describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { PROJECT } from "../../project"
import { annotations, invoke, selectTools } from "../tool"
import { substackDraftCreate } from "./create"
import { createDraft } from "./create-send"
import { BODY, TITLE, cleanUpCreate, createArgs, createFixture } from "./create.testing"
import {
  MAX_MARKDOWN_LENGTH,
  MAX_SUBTITLE_LENGTH,
  MAX_TITLE_LENGTH,
  draftCreateInput,
  draftCreateOutput,
} from "./write-schemas"

afterEach(cleanUpCreate)

const TOOLSETS = { names: PROJECT.toolsets, defaults: PROJECT.defaultToolsets }

describe("substack_draft_create", () => {
  test("is an add tool of the publishing toolset, on by default and left out by read_only", () => {
    expect(substackDraftCreate.id).toBe("substack_draft_create")
    expect(substackDraftCreate.title).toBe("Create a Substack draft")
    expect(substackDraftCreate.toolset).toBe("publishing")
    expect(annotations(substackDraftCreate)).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    })
    expect(selectTools([substackDraftCreate], {}, TOOLSETS)).toEqual([substackDraftCreate])
    expect(selectTools([substackDraftCreate], { read_only: true }, TOOLSETS)).toEqual([])
  })

  test("states its intent without a value", () => {
    expect(substackDraftCreate.intent).toBe("About to create a private draft on Substack")
  })

  test("its description says what it does, what it shows and what `uncertain` means", () => {
    const { description } = substackDraftCreate
    for (const word of [
      "admin of",
      "private",
      "nothing is published or emailed",
      "280",
      "400",
      "200,000",
      "`<!-- substack-node:v1 … -->`",
      "`<!-- substack-attrs:v1 … -->`",
      "`details.unconverted`",
      "`upload_dirs`",
      "asked every time",
      "`stale`",
      "`uncertain`",
      "never create it again before a person has looked",
      "daily cap",
    ]) {
      expect(description).toContain(word)
    }
  })

  test("its result holds the account, the publication, the draft, the images and a note", () => {
    expect(Object.keys(draftCreateOutput.shape)).toEqual(["account", "publication", "draft", "images", "note"])
  })
})

describe("the arguments of substack_draft_create", () => {
  test.each([
    ["a title at its limit", { title: "t".repeat(MAX_TITLE_LENGTH) }],
    ["a subtitle at its limit", { subtitle: "s".repeat(MAX_SUBTITLE_LENGTH) }],
    ["a body at its limit", { markdown: "m".repeat(MAX_MARKDOWN_LENGTH) }],
    ["every audience", { audience: "founding" }],
    ["an account and a publication", { account: "default", publication: "ann.substack.com" }],
  ])("accept %s", (_name, parts) => {
    expect(draftCreateInput.safeParse({ title: TITLE, markdown: BODY, ...parts }).success).toBe(true)
  })

  test.each([
    ["a title past its limit", { title: "t".repeat(MAX_TITLE_LENGTH + 1) }],
    ["a subtitle past its limit", { subtitle: "s".repeat(MAX_SUBTITLE_LENGTH + 1) }],
    ["a body past its limit", { markdown: "m".repeat(MAX_MARKDOWN_LENGTH + 1) }],
    ["an unknown audience", { audience: "friends" }],
    ["an unknown argument", { surprise: 1 }],
    ["a title that is not text", { title: 5 }],
    ["a publication that is too long", { publication: "a".repeat(301) }],
    ["no title", { title: undefined }],
    ["no body", { markdown: undefined }],
  ])("refuse %s through invoke, before anything is asked of Substack", async (_name, parts) => {
    const { ctx, call } = await createFixture()
    const error = await invoke(substackDraftCreate, { title: TITLE, markdown: BODY, ...parts }, ctx).catch(
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(ToolError)
    expect((error as ToolError).code).toBe("invalid_argument")
    expect(call.calls).toEqual([])
  })

  test.each([
    ["a blank title", { title: "  \n\t " }],
    ["an empty title", { title: "" }],
    ["a blank body", { markdown: " \n\n  " }],
    ["an empty body", { markdown: "" }],
  ])("refuse %s as invalid_argument, without a request", async (_name, parts) => {
    const { ctx, call } = await createFixture()
    const error = await createDraft(createArgs(parts), ctx, call).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ToolError)
    expect((error as ToolError).code).toBe("invalid_argument")
    expect(call.calls).toEqual([])
    await expect(invoke(substackDraftCreate, { title: TITLE, markdown: BODY, ...parts }, ctx)).rejects.toMatchObject({
      code: "invalid_argument",
    })
  })
})
