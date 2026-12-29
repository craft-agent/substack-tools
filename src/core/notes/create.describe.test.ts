import { afterEach, describe, expect, test } from "bun:test"
import { wholeCallDescription } from "../describe"
import { PROFILE_URL } from "../substack/client"
import { ago, iso, MINUTE_MS } from "../substack/pacing.testing"
import type { ToolContext } from "../tool"
import { describeNote } from "./facts"
import {
  bareProfile,
  cleanUpNotes,
  handledProfile,
  leaveNote,
  noteArgs,
  NOTE_TEXT,
  noteFixture,
  type NoteFixture,
} from "./notes.testing"
import { resolveNote } from "./resolve"
import { noteCreateInput, type NoteCreateInput } from "./schemas"

afterEach(cleanUpNotes)

const ACCOUNT_FACT = { label: "Account", value: { text: "@{handle}", values: { handle: "annexample" } } }
const EFFECT_FACT = { label: "Effect", value: { text: "Public at once; these tools cannot read it back or delete it" } }
const LENGTH_FACT = {
  label: "Length",
  value: { text: "{characters} characters", values: { characters: NOTE_TEXT.length } },
}
const PINS = { account: "7" }

/** The description of `args` as an entry point asks for it, resolved against the fixture's call. */
function described(args: NoteCreateInput, fixture: NoteFixture) {
  const spec = {
    input: noteCreateInput,
    describe: async (parsed: NoteCreateInput, ctx: ToolContext) =>
      describeNote(await resolveNote(parsed, ctx, fixture.call)),
  }
  return wholeCallDescription(spec, args, fixture.ctx)
}

/** The describer's own answer to `args`, which rejects for a call it refuses. */
async function refusalOf(args: NoteCreateInput, fixture: NoteFixture) {
  return describeNote(await resolveNote(args, fixture.ctx, fixture.call))
}

describe("the description of a Note", () => {
  test("shows the account, that it is public at once and its length, then the Note as it will be sent, pinned to the account", async () => {
    const fixture = await noteFixture()
    const description = await described(noteArgs(), fixture)
    expect(description?.headline).toBeUndefined()
    expect(description?.facts).toEqual([ACCOUNT_FACT, EFFECT_FACT, LENGTH_FACT])
    expect(description?.text).toEqual({ label: "Note", body: NOTE_TEXT })
    expect(description?.pins).toEqual(PINS)
  })

  test("shows the text trimmed, as it will be sent, whatever lines it has", async () => {
    const fixture = await noteFixture()
    const description = await described(noteArgs({ text: "\n  one\n\ntwo  \n" }), fixture)
    expect(description?.text).toEqual({ label: "Note", body: "one\n\ntwo" })
    expect(description?.facts[2]).toEqual({
      label: "Length",
      value: { text: "{characters} characters", values: { characters: 8 } },
    })
  })

  test("says one character in the singular", async () => {
    const fixture = await noteFixture()
    const description = await described(noteArgs({ text: " a " }), fixture)
    expect(description?.facts[2]).toEqual({
      label: "Length",
      value: { text: "{characters} character", values: { characters: 1 } },
    })
  })

  test("names the user when the profile gives no handle, or one that is not a plain handle", async () => {
    for (const handle of [undefined, null, "", "a b", "a/b", "x".repeat(61), 7]) {
      const fixture = await noteFixture({ profile: handledProfile({ handle }) })
      const description = await described(noteArgs(), fixture)
      expect(description?.facts[0]).toEqual({ label: "Account", value: { text: "user {id}", values: { id: 7 } } })
      expect(description?.pins).toEqual(PINS)
    }
  })

  test("describes an account that owns no publication at all, as it does any other", async () => {
    const fixture = await noteFixture({ profile: bareProfile() })
    const description = await described(noteArgs(), fixture)
    expect(description?.facts).toEqual([ACCOUNT_FACT, EFFECT_FACT, LENGTH_FACT])
    expect(description?.pins).toEqual(PINS)
  })

  test("counts the addresses it links, after the length, and says one in the singular", async () => {
    const fixture = await noteFixture()
    const two = await described(noteArgs({ text: "https://a.example/x and https://b.example/y" }), fixture)
    expect(two?.facts.slice(3)).toEqual([
      { label: "Links", value: { text: "{count} addresses", values: { count: 2 } } },
    ])
    const one = await described(noteArgs({ text: "see https://a.example/x" }), fixture)
    expect(one?.facts[3]).toEqual({ label: "Links", value: { text: "{count} address", values: { count: 1 } } })
  })

  test("shows no Links fact for a Note without an address", async () => {
    const fixture = await noteFixture()
    const description = await described(noteArgs(), fixture)
    expect(description?.facts.map(({ label }) => label)).toEqual(["Account", "Effect", "Length"])
  })

  test("names one earlier Note whose outcome is unknown, and none of another tool", async () => {
    const fixture = await noteFixture()
    await leaveNote(fixture, 1)
    await leaveNote(fixture, 2, "substack_draft_publish")
    const description = await described(noteArgs(), fixture)
    expect(description?.facts.slice(3)).toEqual([
      { label: "Earlier call", value: { text: "outcome unknown, sent {at}", values: { at: iso(ago(MINUTE_MS)) } } },
    ])
  })

  test("counts several and says when the latest was sent, after the links", async () => {
    const fixture = await noteFixture()
    await leaveNote(fixture, 3)
    await leaveNote(fixture, 1)
    await leaveNote(fixture, 2)
    const description = await described(noteArgs({ text: "https://a.example/x" }), fixture)
    expect(description?.facts.map(({ label }) => label)).toEqual([
      "Account",
      "Effect",
      "Length",
      "Links",
      "Earlier call",
    ])
    expect(description?.facts.at(-1)).toEqual({
      label: "Earlier call",
      value: {
        text: "{count} with an unknown outcome, the latest sent {at}",
        values: { count: 3, at: iso(ago(MINUTE_MS)) },
      },
    })
  })

  test("an unsettled Note stops nothing: the description is drawn as it would be without it", async () => {
    const fixture = await noteFixture()
    const before = await described(noteArgs(), fixture)
    await leaveNote(fixture, 1)
    const after = await described(noteArgs(), fixture)
    expect(after?.facts.slice(0, -1)).toEqual(before?.facts)
    expect(after?.text).toEqual(before?.text)
    expect(after?.pins).toEqual(before?.pins)
  })

  test("a text that is refused is refused with invalid_argument, and nothing is read for it", async () => {
    const fixture = await noteFixture()
    await expect(refusalOf(noteArgs({ text: "  " }), fixture)).rejects.toMatchObject({ code: "invalid_argument" })
    expect(fixture.call.calls).toEqual([])
  })
})

describe("the reads behind a description", () => {
  test("one description is one paced read of the profile, and overlapping ones share it", async () => {
    const fixture = await noteFixture()
    const { ctx, call } = fixture
    await Promise.all([resolveNote(noteArgs(), ctx, call), resolveNote(noteArgs(), ctx, call)])
    expect(call.calls).toEqual([{ account: undefined, kind: "read" }])
    expect(call.requests).toEqual([PROFILE_URL])
    expect(call.writes).toEqual([])
  })

  test("the same state gives the same description, and each is read again", async () => {
    const fixture = await noteFixture()
    const first = await described(noteArgs(), fixture)
    const second = await described(noteArgs(), fixture)
    expect(second).toEqual(first)
    expect(fixture.call.calls).toHaveLength(2)
  })

  test("a resolution holds the account, the signed-in user, the handle, the plan and the earlier Notes", async () => {
    const fixture = await noteFixture()
    await leaveNote(fixture, 1)
    const resolution = await resolveNote(noteArgs({ account: "default" }), fixture.ctx, fixture.call)
    expect(resolution).toMatchObject({
      account: "default",
      userId: 7,
      handle: "annexample",
      plan: { text: NOTE_TEXT, characters: NOTE_TEXT.length },
      unsettled: [{ tool: "substack_note_create", publication: null, draft: null, status: "uncertain" }],
    })
  })

  test("a profile that does not say who is signed in has no description", async () => {
    const fixture = await noteFixture({ profile: handledProfile({ id: undefined }) })
    expect(await described(noteArgs(), fixture)).toBeUndefined()
  })
})
