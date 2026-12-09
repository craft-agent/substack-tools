import { afterEach, describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { PROFILE_URL } from "../substack/client"
import { toolError } from "../substack/client.testing"
import { LEDGER_FILE } from "../substack/outbox-ledger"
import { readUnsettledWrites } from "../substack/outbox-read"
import { listOutbox } from "../substack/outbox.testing"
import { NOW } from "../substack/pacing.testing"
import { outboxEntries } from "../drafts/update.testing"
import {
  bareProfile,
  cleanUpNotes,
  FEED_PARTS,
  handledProfile,
  HANDLE,
  NOTE_ID,
  noteArgs,
  NOTE_TEXT,
  NOTE_URL,
  noteFixture,
  postedNote,
  type NoteFixture,
} from "./notes.testing"
import { MAX_NOTE_LENGTH, noteCreateOutput } from "./schemas"
import { postNote } from "./send"

afterEach(cleanUpNotes)

const NOTE_DOCUMENT = {
  type: "doc",
  attrs: { schemaVersion: "v1" },
  content: [{ type: "paragraph", content: [{ type: "text", text: NOTE_TEXT }] }],
}

/** Checks that a refused call sent nothing, opened no ledger and counts no write. */
async function expectNothingSent(fixture: NoteFixture): Promise<void> {
  expect(fixture.call.writes).toEqual([])
  expect(await outboxEntries(fixture)).toEqual([])
  expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
}

describe("posting a Note", () => {
  test("sends one POST to the feed's address, with its trailing slash, carrying the document and nothing else", async () => {
    const fixture = await noteFixture()
    await postNote(noteArgs(), fixture.ctx, fixture.call)
    expect(fixture.call.writes).toHaveLength(1)
    const [write] = fixture.posts()
    expect(write?.method).toBe("POST")
    expect(write?.url.href).toBe("https://substack.com/api/v1/comment/feed/")
    expect(write?.json).toEqual({ bodyJson: NOTE_DOCUMENT, ...FEED_PARTS })
    expect(Object.keys(write?.json as object).sort()).toEqual(["bodyJson", "replyMinimumRole", "surface", "tabId"])
  })

  test("sends the document as an object, a paragraph for each line and a link for a bare address", async () => {
    const fixture = await noteFixture()
    await postNote(noteArgs({ text: "one\n\nsee https://example.com/a." }), fixture.ctx, fixture.call)
    const [write] = fixture.posts()
    expect((write?.json as { bodyJson: unknown }).bodyJson).toEqual({
      type: "doc",
      attrs: { schemaVersion: "v1" },
      content: [
        { type: "paragraph", content: [{ type: "text", text: "one" }] },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "see " },
            {
              type: "text",
              text: "https://example.com/a",
              marks: [{ type: "link", attrs: { href: "https://example.com/a" } }],
            },
            { type: "text", text: "." },
          ],
        },
      ],
    })
  })

  test("is one call of the write kind that reads only the profile, before the post", async () => {
    const fixture = await noteFixture()
    await postNote(noteArgs({ account: "default" }), fixture.ctx, fixture.call)
    expect(fixture.call.calls).toEqual([{ account: "default", kind: "write" }])
    expect(fixture.call.requests).toEqual([PROFILE_URL])
  })

  test("an account that owns no publication posts one all the same", async () => {
    const fixture = await noteFixture({ profile: bareProfile() })
    const result = await postNote(noteArgs(), fixture.ctx, fixture.call)
    expect(fixture.posts()).toHaveLength(1)
    expect(result.posted).toEqual({ id: NOTE_ID, url: NOTE_URL })
  })

  test("its result names the account, the Note with its address and what cannot be done to it", async () => {
    const fixture = await noteFixture()
    const result = await postNote(noteArgs(), fixture.ctx, fixture.call)
    expect(result).toEqual({
      account: "default",
      posted: { id: NOTE_ID, url: NOTE_URL },
      note: "The Note is public now. These tools cannot read, change or delete it.",
    })
    expect(noteCreateOutput.safeParse(result).success).toBe(true)
  })

  test("writes the step down before it is sent, with the tool and neither a publication nor a draft, and leaves nothing behind when it is done", async () => {
    let seen: unknown
    const fixture = await noteFixture({
      post: async () => {
        const [dir] = await listOutbox(fixture.outbox.paths)
        seen = JSON.parse(await readFile(join(fixture.outbox.paths.outbox, dir!, LEDGER_FILE), "utf8"))
        return postedNote()
      },
    })
    await postNote(noteArgs(), fixture.ctx, fixture.call)
    expect(seen).toMatchObject({
      version: 1,
      tool: "substack_note_create",
      publication: null,
      draft: null,
      steps: [{ step: "post_note", decisive: true, status: "sending" }],
    })
    expect(await listOutbox(fixture.outbox.paths)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
  })

  test("takes the limit's worth of characters", async () => {
    const fixture = await noteFixture()
    await postNote(noteArgs({ text: "a".repeat(MAX_NOTE_LENGTH) }), fixture.ctx, fixture.call)
    expect(fixture.posts()).toHaveLength(1)
  })
})

describe("the address of the Note a post gives", () => {
  test.each([
    ["a handle with letters and digits", HANDLE, `https://substack.com/@${HANDLE}/note/c-${NOTE_ID}`],
    ["a handle with capitals, `_` and `-`", "Ann_Example-9", `https://substack.com/@Ann_Example-9/note/c-${NOTE_ID}`],
    ["a handle of exactly 60 characters", "h".repeat(60), `https://substack.com/@${"h".repeat(60)}/note/c-${NOTE_ID}`],
    ["a handle of 61 characters", "h".repeat(61), null],
    ["a handle with a slash", "ann/example", null],
    ["a handle with a space", "ann example", null],
    ["a handle with a dot", "ann.example", null],
    ["a handle with a non-ASCII letter", "année", null],
    ["a handle that is empty", "", null],
    ["a handle that is a number", 7, null],
    ["no handle", undefined, null],
  ])("%s", async (_name, handle, url) => {
    const fixture = await noteFixture({ profile: handledProfile({ handle }) })
    const { posted } = await postNote(noteArgs(), fixture.ctx, fixture.call)
    expect(posted).toEqual({ id: NOTE_ID, url })
  })

  test("is the id the reply gives, whatever else it holds", async () => {
    const fixture = await noteFixture({ post: () => postedNote({ id: 99, user_id: 5, body: "other" }) })
    const { posted } = await postNote(noteArgs(), fixture.ctx, fixture.call)
    expect(posted.id).toBe(99)
    expect(posted.url).toBe(`https://substack.com/@${HANDLE}/note/c-99`)
  })
})

describe("a Note that is refused before anything is sent", () => {
  test.each([
    ["a text that is blank", "   \n ", "empty"],
    ["a text that is too long", "a".repeat(MAX_NOTE_LENGTH + 1), "too_long"],
  ])("%s sends nothing and makes no call", async (_name, text, reason) => {
    const fixture = await noteFixture()
    const error = await toolError(postNote({ text }, fixture.ctx, fixture.call))
    expect(error.code).toBe("invalid_argument")
    expect(error.details?.reason).toBe(reason)
    expect(fixture.call.calls).toEqual([])
    await expectNothingSent(fixture)
  })

  test("a profile that does not say who is signed in sends nothing and opens no ledger", async () => {
    const fixture = await noteFixture({ profile: handledProfile({ id: undefined }) })
    const error = await toolError(postNote(noteArgs(), fixture.ctx, fixture.call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toEqual({ reason: "unexpected_reply" })
    expect(fixture.call.requests).toEqual([PROFILE_URL])
    await expectNothingSent(fixture)
  })
})
