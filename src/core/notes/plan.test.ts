import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { noteDocument } from "./document"
import { gateNote, planNote } from "./plan"
import { MAX_NOTE_LENGTH } from "./schemas"
import { NOTE_TEXT, noteArgs } from "./notes.testing"

/** The error `run` throws; fails the test when it does not throw a `ToolError`. */
function refusal(run: () => unknown): ToolError {
  try {
    run()
  } catch (error) {
    if (error instanceof ToolError) return error
    throw error
  }
  throw new Error("expected a ToolError")
}

/** White space that is not a space: a line separator and a no-break space. */
const LINE_SEPARATOR = String.fromCharCode(0x2028)
const NO_BREAK_SPACE = String.fromCharCode(0xa0)

/** Arguments that skip the schema, so a text the schema would refuse still reaches the plan. */
const args = (text: string) => ({ text })

describe("the plan of a Note", () => {
  test("is the trimmed text, its length in characters and its document", () => {
    const plan = planNote(noteArgs({ text: "  one\n\ntwo \n" }))
    expect(plan).toEqual({ text: "one\n\ntwo", characters: 8, document: noteDocument("one\n\ntwo") })
  })

  test("counts the length after the trim, so spaces around a text of the limit's length are free", () => {
    const plan = planNote(args(` \n${"a".repeat(MAX_NOTE_LENGTH)}\n `))
    expect(plan.characters).toBe(MAX_NOTE_LENGTH)
  })

  test("accepts exactly the limit and refuses one over, with the count and the limit", () => {
    expect(planNote(args("a".repeat(MAX_NOTE_LENGTH))).characters).toBe(5000)
    const error = refusal(() => planNote(args("a".repeat(MAX_NOTE_LENGTH + 1))))
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "too_long", characters: 5001, max: 5000 })
  })

  test("counts a character outside the basic plane once", () => {
    expect(planNote(args("😀".repeat(MAX_NOTE_LENGTH))).characters).toBe(MAX_NOTE_LENGTH)
    expect(refusal(() => planNote(args("😀".repeat(MAX_NOTE_LENGTH + 1)))).details).toEqual({
      reason: "too_long",
      characters: 5001,
      max: 5000,
    })
    expect(planNote(args("a😀b")).characters).toBe(3)
  })

  test.each([[""], [" "], ["\n\t \r\n"], [`${LINE_SEPARATOR} ${NO_BREAK_SPACE}`]])("refuses %j as empty", (text) => {
    const error = refusal(() => planNote(args(text)))
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "empty" })
  })

  test("an error holds nothing of the text", () => {
    const long = `${NOTE_TEXT}${"x".repeat(MAX_NOTE_LENGTH)}`
    const error = refusal(() => planNote(args(long)))
    expect(JSON.stringify([error.message, error.details])).not.toContain(NOTE_TEXT)
  })

  test("the same arguments give the same plan", () => {
    expect(planNote(noteArgs())).toEqual(planNote(noteArgs()))
  })
})

describe("the gate of a Note", () => {
  test("passes what the plan passes and refuses what it refuses, reading and contacting nothing", () => {
    expect(gateNote(noteArgs())).toBeUndefined()
    expect(refusal(() => gateNote(args("  "))).details).toEqual({ reason: "empty" })
    expect(refusal(() => gateNote(args("a".repeat(MAX_NOTE_LENGTH + 1)))).details?.reason).toBe("too_long")
  })
})
