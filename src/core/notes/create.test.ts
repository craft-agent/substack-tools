import { afterEach, describe, expect, test } from "bun:test"
import { PROJECT } from "../../project"
import { ALL_TOOLS } from "../../tools"
import { ToolError } from "../errors"
import { isPersonOnly } from "../grant/guard"
import { writeTargets } from "../targets"
import { annotations, invoke, REQUIRES_USER_INTERACTION, selectTools, toolMeta } from "../tool"
import { substackNoteCreate } from "./create"
import { cleanUpNotes, noteArgs, noteFixture } from "./notes.testing"
import { gateNote } from "./plan"
import { MAX_NOTE_LENGTH, noteCreateInput, noteCreateOutput } from "./schemas"

afterEach(cleanUpNotes)

const TOOLSETS = { names: PROJECT.toolsets, defaults: PROJECT.defaultToolsets }

describe("substack_note_create", () => {
  test("is an administrative tool of the notes toolset, on by default and left out by read_only", () => {
    expect(substackNoteCreate.id).toBe("substack_note_create")
    expect(substackNoteCreate.title).toBe("Post a Substack Note")
    expect(substackNoteCreate.toolset).toBe("notes")
    expect(substackNoteCreate.class).toBe("administrative")
    expect(annotations(substackNoteCreate)).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    })
    expect(toolMeta(substackNoteCreate)).toEqual({ [REQUIRES_USER_INTERACTION]: true })
    expect(selectTools([substackNoteCreate], {}, TOOLSETS)).toEqual([substackNoteCreate])
    expect(selectTools([substackNoteCreate], { read_only: true }, TOOLSETS)).toEqual([])
    expect(selectTools([substackNoteCreate], { toolsets: ["posts"] }, TOOLSETS)).toEqual([])
  })

  test("is one of the package's tools, and its toolset one of its default toolsets", () => {
    expect(ALL_TOOLS).toContain(substackNoteCreate)
    expect(PROJECT.toolsets).toContain("notes")
    expect(PROJECT.defaultToolsets).toContain("notes")
  })

  test("states its intent without a value", () => {
    expect(substackNoteCreate.intent).toBe("About to post a Note on Substack")
  })

  test("its description says what a Note is, that the text is plain, the limit, that it is public at once, what it shows and what `uncertain` means", () => {
    const { description } = substackNoteCreate
    for (const word of [
      "short public text",
      "needs no publication",
      "plain",
      "one paragraph",
      "becomes a link",
      "Markdown is posted as written",
      "no image",
      "5,000 characters",
      "`empty`",
      "`too_long`",
      "public at once",
      "cannot read it back",
      "show the person the text first",
      "the text as it will be sent",
      "asked every time",
      "`stale`",
      "whose outcome is unknown",
      "`uncertain`",
      "nothing here reads Notes",
      "profile on Substack",
      "never post it again before they have looked",
      "Nothing is retried",
      "daily cap",
    ]) {
      expect(description).toContain(word)
    }
  })

  test("its result holds the account, the Note and a note", () => {
    expect(Object.keys(noteCreateOutput.shape)).toEqual(["account", "posted", "note"])
  })

  test("takes the text, which has no default, and an account; nothing else", () => {
    const { properties, required } = noteCreateInput.toJSONSchema()
    expect(required).toEqual(["text"])
    expect(Object.keys(properties ?? {})).toEqual(["account", "text"])
    expect(properties?.text).toMatchObject({ type: "string", maxLength: MAX_NOTE_LENGTH * 2 })
    expect(properties?.text).not.toHaveProperty("default")
  })

  test("gates a call by what its arguments alone decide", () => {
    expect(substackNoteCreate.gate).toBe(gateNote)
  })

  test("writes to `*`, which no harness stores, and reads nothing to say so", async () => {
    const { ctx, call } = await noteFixture()
    expect(await writeTargets(substackNoteCreate, noteArgs(), ctx)).toEqual(["*"])
    expect(call.calls).toEqual([])
  })

  test("declares the bounds `length` and `unsettled`, and can be granted: it is not person-only", () => {
    expect(substackNoteCreate.bounds).toEqual({
      length: { kind: "max", description: expect.any(String) },
      unsettled: { kind: "max", description: expect.any(String) },
    })
    expect(substackNoteCreate.measure).toBeFunction()
    expect(isPersonOnly(substackNoteCreate)).toBe(false)
  })
})

describe("the arguments of substack_note_create", () => {
  test.each([
    ["no text", { text: undefined }],
    ["a text that is a number", { text: 7 }],
    ["a text that is null", { text: null }],
    ["a text past what the schema reads", { text: "a".repeat(MAX_NOTE_LENGTH * 2 + 1) }],
    ["an unknown argument", { surprise: 1 }],
    ["an image", { image: "/tmp/a.png" }],
    ["a link attachment", { link: "https://example.com" }],
    ["a reply", { reply_to: "5" }],
    ["a publication", { publication: "ann.substack.com" }],
  ])("refuse %s through invoke as invalid_argument, before anything is asked of Substack", async (_name, parts) => {
    const { ctx } = await noteFixture()
    const error = await invoke(substackNoteCreate, { text: "hello", ...parts }, ctx).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ToolError)
    expect((error as ToolError).code).toBe("invalid_argument")
  })

  test.each([
    ["a text that is blank", "  \n ", "empty"],
    ["a text over the limit", "a".repeat(MAX_NOTE_LENGTH + 1), "too_long"],
  ])("refuse %s through invoke from the gate, saying why and without a request", async (_name, text, reason) => {
    const { ctx, call } = await noteFixture()
    await expect(invoke(substackNoteCreate, { text }, ctx)).rejects.toMatchObject({
      code: "invalid_argument",
      details: { reason },
    })
    expect(call.calls).toEqual([])
  })

  test("accept a text of the limit's length, with an account", () => {
    expect(noteCreateInput.safeParse({ text: "a".repeat(MAX_NOTE_LENGTH), account: "default" }).success).toBe(true)
  })
})
