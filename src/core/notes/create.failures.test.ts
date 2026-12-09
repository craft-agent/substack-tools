import { afterEach, describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { outboxText } from "../drafts/create.testing"
import { ToolError } from "../errors"
import { failure, uncertain } from "../substack/client-reply"
import { toolError } from "../substack/client.testing"
import { PROFILE_URL } from "../substack/client"
import { IN_PROGRESS_GRACE_MS, readUnsettledWrites } from "../substack/outbox-read"
import { NOW } from "../substack/pacing.testing"
import { outboxEntries } from "../drafts/update.testing"
import {
  accountRow,
  cleanUpNotes,
  NOTE_TEXT,
  noteArgs,
  noteFixture,
  type NoteAnswers,
  type NoteFixture,
} from "./notes.testing"
import { postNote } from "./send"

afterEach(cleanUpNotes)

/** Substack's own `uncertain`: a server error on the request that posts. */
const SERVER_ERROR = (): never => {
  throw uncertain("status", "substack.com/api/v1/comment/feed/ answered with status 500.", { status: 500 })
}

/** Checks that neither the message, the details, the cause nor anything in the outbox holds the text. */
async function expectNoText(error: ToolError, fixture: NoteFixture): Promise<void> {
  const shown = JSON.stringify([error.message, error.details, (error.cause as ToolError | undefined)?.message])
  const stored = await outboxText(fixture.outbox.paths).catch(() => "")
  expect(shown).not.toContain(NOTE_TEXT)
  expect(stored).not.toContain(NOTE_TEXT)
}

/** Posts the Note against `answers` and gives the error it fails with. */
async function failed(answers: NoteAnswers) {
  const fixture = await noteFixture(answers)
  const error = await toolError(postNote(noteArgs(), fixture.ctx, fixture.call))
  return { fixture, error }
}

describe("a Note Substack refuses", () => {
  test("a 400 is an upstream error, not uncertain, with one request and no ledger", async () => {
    const refusal = new ToolError("upstream_error", "substack.com/api/v1/comment/feed/ answered with status 400.", {
      details: { reason: "status", status: 400 },
    })
    const { fixture, error } = await failed({
      post: () => {
        throw refusal
      },
    })
    expect(error).toBe(refusal)
    expect(fixture.posts()).toHaveLength(1)
    expect(fixture.call.requests).toEqual([PROFILE_URL])
    expect(await outboxEntries(fixture)).toEqual([])
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toEqual({ writes: [], total: 0 })
    await expectNoText(error, fixture)
  })

  test("a failure that is not uncertain passes through as it is", async () => {
    const limited = failure("rate_limited", "substack", "slow down")
    const { error } = await failed({
      post: () => {
        throw limited
      },
    })
    expect(error).toBe(limited)
  })
})

describe("a Note that may have been posted", () => {
  test("a server error is uncertain, with exactly one POST and no read after it", async () => {
    const { fixture, error } = await failed({ post: SERVER_ERROR })
    expect(error.code).toBe("uncertain")
    expect(error.details).toEqual({ reason: "status", status: 500, step: "post_note" })
    expect(error.message).toContain("answered with status 500. The request may have been carried out.")
    expect(error.message).toContain("The Note may have been posted.")
    expect(error.message).toContain("These tools cannot read Notes")
    expect(error.message).toContain("look at the account's profile on Substack")
    expect(error.message).toContain("do not post it again before a person has looked")
    expect(error.message).not.toContain("Hint only")
    expect((error.cause as ToolError).code).toBe("uncertain")
    expect(fixture.posts()).toHaveLength(1)
    expect(fixture.call.requests).toEqual([PROFILE_URL])
    expect(fixture.call.calls).toEqual([{ account: undefined, kind: "write" }])
    await expectNoText(error, fixture)
  })

  test("leaves the ledger, with no publication and no draft, and nothing but the ledger in its directory", async () => {
    const { fixture } = await failed({ post: SERVER_ERROR })
    expect(await readUnsettledWrites(fixture.outbox.paths, NOW)).toMatchObject({
      writes: [
        { tool: "substack_note_create", publication: null, draft: null, step: "post_note", status: "uncertain" },
      ],
      total: 1,
    })
    expect(await readdir(fixture.outbox.paths.outbox, { recursive: true })).toEqual([
      expect.stringMatching(/^[0-9a-f]{32}$/),
      expect.stringMatching(/^[0-9a-f]{32}\/ledger\.json$/),
    ])
  })

  test.each([
    ["an array", []],
    ["null", null],
    ["text", "ok"],
    ["a number", 7],
    ["an object without an id", {}],
    ["an id of 0", { id: 0 }],
    ["a negative id", { id: -3 }],
    ["an id that is not whole", { id: 1.5 }],
    ["an id that is text", { id: "5" }],
    ["an id that is null", { id: null }],
    ["an id beyond a safe integer", { id: 2 ** 53 }],
  ])("a 2xx reply that is %s is uncertain, with one POST, and the ledger stays", async (_name, reply) => {
    const { fixture, error } = await failed({ post: () => reply })
    expect(error.code).toBe("uncertain")
    expect(error.details).toEqual({ reason: "unexpected_reply", step: "post_note" })
    expect(error.message).toContain("The Note may have been posted.")
    expect(fixture.posts()).toHaveLength(1)
    expect(fixture.call.requests).toEqual([PROFILE_URL])
    expect((await readUnsettledWrites(fixture.outbox.paths, NOW)).writes).toMatchObject([
      { step: "post_note", status: "uncertain" },
    ])
    await expectNoText(error, fixture)
  })

  test("the account read then names the Note, with no publication, and nothing of its text", async () => {
    const { fixture } = await failed({ post: SERVER_ERROR })
    const row = await accountRow(fixture)
    expect(row?.unsettled_writes).toEqual([
      {
        tool: "substack_note_create",
        publication: null,
        draft: null,
        step: "post_note",
        status: "uncertain",
        started: expect.any(String),
        at: expect.any(String),
      },
    ])
    expect(row?.unsettled_writes_total).toBe(1)
    expect(JSON.stringify(row)).not.toContain(NOTE_TEXT)
  })
})

describe("an abort", () => {
  test("during the post passes untouched, reads nothing after it and leaves the step as being sent", async () => {
    const aborted = Object.assign(new Error("aborted"), { name: "AbortError" })
    const fixture = await noteFixture({
      post: () => {
        throw aborted
      },
    })
    await expect(postNote(noteArgs(), fixture.ctx, fixture.call)).rejects.toBe(aborted)
    expect(fixture.call.requests).toEqual([PROFILE_URL])
    expect((await readUnsettledWrites(fixture.outbox.paths, NOW + IN_PROGRESS_GRACE_MS)).writes).toMatchObject([
      { tool: "substack_note_create", publication: null, step: "post_note", status: "unanswered" },
    ])
    expect((await accountRow(fixture))?.unsettled_writes_total).toBe(0)
  })
})
