import { afterEach, describe, expect, test } from "bun:test"
import { PROFILE_URL } from "../substack/client"
import type { ConfirmRequest } from "../tool"
import { substackNoteCreate } from "./create"
import { confirmMessage } from "./facts"
import {
  cleanUpNotes,
  handledProfile,
  leaveNote,
  noteArgs,
  NOTE_TEXT,
  noteFixture,
  type NoteAnswers,
} from "./notes.testing"
import { resolveNote } from "./resolve"
import { postNoteWithConsent } from "./send"

afterEach(cleanUpNotes)

const MIDDLE = "public at once? These tools cannot read it back or delete it."

/** The message the form is asked with for `args` against `answers`, and what the call did. */
async function asked(args = noteArgs(), answers: NoteAnswers = {}, answer = true) {
  const fixture = await noteFixture(answers)
  const requests: ConfirmRequest[] = []
  const ctx = {
    ...fixture.ctx,
    confirm: async (request: ConfirmRequest) => {
      requests.push(request)
      return answer
    },
  }
  const result = await postNoteWithConsent(substackNoteCreate, args, ctx, fixture.call).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  )
  return { fixture, requests, result }
}

describe("the message of the tool's own form", () => {
  test("names the account, the length, that it is public at once and how it begins, on one line", async () => {
    const { requests } = await asked()
    expect(requests).toEqual([
      {
        tool: "substack_note_create",
        message: `Post a Note of ${NOTE_TEXT.length} characters as @annexample, ${MIDDLE} It begins: "${NOTE_TEXT}"`,
      },
    ])
    expect(requests[0]?.message).not.toContain("\n")
  })

  test("names the user when there is no handle, and says one character in the singular", async () => {
    const { requests } = await asked(noteArgs({ text: "a" }), { profile: handledProfile({ handle: undefined }) })
    expect(requests[0]?.message).toBe(`Post a Note of 1 character as user 7, ${MIDDLE} It begins: "a"`)
  })

  test("is one line even for a text written on several", async () => {
    const { requests } = await asked(noteArgs({ text: "first line\n\n  second\tline\r\nthird" }))
    expect(requests[0]?.message).toContain('It begins: "first line second line third"')
    expect(requests[0]?.message).not.toMatch(/[\n\r]/)
  })

  test("cuts how the Note begins to 120 characters, and says so", async () => {
    const long = await asked(noteArgs({ text: "b".repeat(130) }))
    expect(long.requests[0]?.message).toContain(`It begins: "${"b".repeat(120)}…"`)
    expect(long.requests[0]?.message).toContain("Post a Note of 130 characters")
    const exact = await asked(noteArgs({ text: "b".repeat(120) }))
    expect(exact.requests[0]?.message).toContain(`It begins: "${"b".repeat(120)}"`)
  })

  test("cuts by characters, never through a character outside the basic plane", async () => {
    const { requests } = await asked(noteArgs({ text: "😀".repeat(130) }))
    expect(requests[0]?.message).toContain(`It begins: "${"😀".repeat(120)}…"`)
  })

  test("is the one confirmMessage of a resolution", async () => {
    const fixture = await noteFixture()
    const resolution = await resolveNote(noteArgs(), fixture.ctx, fixture.call)
    expect(confirmMessage(resolution)).toContain(`as @annexample, ${MIDDLE}`)
  })
})

describe("a Note that asks the person first", () => {
  test("is asked once, after one read and before the write call, and posts on a yes", async () => {
    const { fixture, requests, result } = await asked()
    expect(requests).toHaveLength(1)
    expect(result).toMatchObject({ value: { posted: { id: 4321 } } })
    expect(fixture.call.calls).toEqual([
      { account: undefined, kind: "read" },
      { account: undefined, kind: "write" },
    ])
    expect(fixture.posts()).toHaveLength(1)
  })

  test("is declined on a no, with nothing sent but the one read, and no ledger", async () => {
    const { fixture, requests, result } = await asked(noteArgs(), {}, false)
    expect(requests).toHaveLength(1)
    expect(result).toMatchObject({ error: { code: "declined" } })
    expect(fixture.call.calls).toEqual([{ account: undefined, kind: "read" }])
    expect(fixture.posts()).toEqual([])
    expect(await fixture.outbox.outbox.unsettled()).toEqual([])
  })

  test("is declined on an answer that is not a plain yes", async () => {
    for (const answer of [null, "yes", 1, 0]) {
      const { fixture, result } = await asked(noteArgs(), {}, answer as unknown as boolean)
      expect(result).toMatchObject({ error: { code: "declined" } })
      expect(fixture.posts()).toEqual([])
    }
  })

  test("an earlier Note whose outcome is unknown stops nothing: the person is asked once and a yes posts", async () => {
    const fixture = await noteFixture()
    await leaveNote(fixture, 1)
    const requests: ConfirmRequest[] = []
    const confirm = async (request: ConfirmRequest): Promise<boolean> => {
      requests.push(request)
      return true
    }
    await postNoteWithConsent(substackNoteCreate, noteArgs(), { ...fixture.ctx, confirm }, fixture.call)
    expect(requests).toHaveLength(1)
    expect(fixture.posts()).toHaveLength(1)
  })

  test("a text that is refused is never asked about", async () => {
    const { fixture, requests, result } = await asked({ text: "  \n " })
    expect(requests).toEqual([])
    expect(result).toMatchObject({ error: { code: "invalid_argument", details: { reason: "empty" } } })
    expect(fixture.call.calls).toEqual([])
    expect(fixture.posts()).toEqual([])
  })

  test("without a form of its own the harness's approval stands: nothing is read for one, and it posts", async () => {
    const fixture = await noteFixture()
    await postNoteWithConsent(substackNoteCreate, noteArgs(), fixture.ctx, fixture.call)
    expect(fixture.call.calls).toEqual([{ account: undefined, kind: "write" }])
    expect(fixture.call.requests).toEqual([PROFILE_URL])
    expect(fixture.posts()).toHaveLength(1)
  })
})
