import { afterEach, describe, expect, test } from "bun:test"
import { fakeCall } from "./call.testing"
import type { UnsettledWrite } from "./outbox-read"
import { idOf, ledgerOf, ledgerStep, leftover, tempOutbox, type TempOutbox } from "./outbox.testing"
import { ago, iso, MINUTE_MS } from "./pacing.testing"
import { countUnsettled, unsettledBy, unsettledFacts } from "./unsettled"

const TOOL = "substack_draft_publish"
const OTHER_TOOL = "substack_draft_schedule"

const temps: TempOutbox[] = []

afterEach(async () => {
  await Promise.all(temps.splice(0).map((temp) => temp.remove()))
})

/** An unsettled write of `tool` on `draft`, sent at `at`. */
function write(tool: string, draft: number | null, at = "2026-03-01T11:00:00.000Z"): UnsettledWrite {
  return { tool, publication: "ann.substack.com", draft, step: "publish", status: "uncertain", started: at, at }
}

describe("unsettledBy", () => {
  const writes = [
    write(TOOL, 7, "2026-03-01T11:30:00.000Z"),
    write(OTHER_TOOL, 7),
    write(TOOL, 8),
    write(TOOL, null),
    write(TOOL, 7, "2026-03-01T10:00:00.000Z"),
  ]

  test("keeps the writes of the tool on the draft, in their order", () => {
    expect(unsettledBy(writes, TOOL, 7)).toEqual([writes[0], writes[4]])
  })

  test("keeps the writes of the tool on every draft, and on none, when no draft is given", () => {
    expect(unsettledBy(writes, TOOL)).toEqual([writes[0], writes[2], writes[3], writes[4]])
  })

  test("gives none for a tool or a draft that has none, and never changes what it is given", () => {
    const before = [...writes]
    expect(unsettledBy(writes, "substack_note_create")).toEqual([])
    expect(unsettledBy(writes, TOOL, 9)).toEqual([])
    expect(unsettledBy([], TOOL, 7)).toEqual([])
    expect(writes).toEqual(before)
  })

  test("keeps a write that has no publication", () => {
    const note = { ...write("substack_note_create", null), publication: null }
    expect(unsettledBy([note, ...writes], "substack_note_create")).toEqual([note])
  })
})

/** A call over a real outbox that holds `leaving` earlier writes, the `n`th sent `n` minutes before the fixture's moment. */
async function callLeaving(leaving: { tool?: string; draft?: number | null; publication?: string | null }[]) {
  const temp = await tempOutbox()
  temps.push(temp)
  for (const [index, parts] of leaving.entries()) {
    const n = index + 1
    const at = iso(ago(n * MINUTE_MS))
    await leftover(
      temp.paths,
      idOf(n),
      ledgerOf([ledgerStep({ at })], { tool: TOOL, draft: null, started: at, ...parts }),
    )
  }
  return fakeCall(() => null, "default", { outbox: temp.outbox })
}

describe("countUnsettled", () => {
  test("counts the earlier calls of the tool on the draft, through one read call that sends nothing", async () => {
    const call = await callLeaving([{ draft: 7 }, { draft: 7 }, { draft: 8 }, { tool: OTHER_TOOL, draft: 7 }])
    expect(await countUnsettled(call, "default", TOOL, 7)).toBe(2)
    expect(await countUnsettled(call, undefined, TOOL)).toBe(3)
    expect(call.calls).toEqual([
      { account: "default", kind: "read" },
      { account: undefined, kind: "read" },
    ])
    expect(call.requests).toEqual([])
    expect(call.writes).toEqual([])
  })

  test("counts the calls of a tool whose writes have no draft or publication, when no draft is given", async () => {
    const call = await callLeaving([
      { tool: "substack_note_create", publication: null },
      { tool: "substack_note_create", publication: null },
      { draft: 7 },
    ])
    expect(await countUnsettled(call, undefined, "substack_note_create")).toBe(2)
  })

  test("counts none when nothing was left", async () => {
    const call = await callLeaving([])
    expect(await countUnsettled(call, undefined, TOOL, 7)).toBe(0)
  })
})

describe("the Earlier call fact", () => {
  test("is none when there is no earlier call", () => {
    expect(unsettledFacts([])).toEqual([])
  })

  test("says that the outcome is unknown, and when it was sent, for one", () => {
    expect(unsettledFacts([write(TOOL, 7, "2026-03-01T11:59:00.000Z")])).toEqual([
      {
        label: "Earlier call",
        value: { text: "outcome unknown, sent {at}", values: { at: "2026-03-01T11:59:00.000Z" } },
      },
    ])
  })

  test("counts them and says when the latest was sent, whatever order they come in", () => {
    const early = write(TOOL, 7, "2026-03-01T11:00:00.000Z")
    const late = write(TOOL, 7, "2026-03-01T11:59:00.000Z")
    const middle = write(TOOL, 7, "2026-03-01T11:30:00.000Z")
    const expected = [
      {
        label: "Earlier call",
        value: {
          text: "{count} with an unknown outcome, the latest sent {at}",
          values: { count: 3, at: "2026-03-01T11:59:00.000Z" },
        },
      },
    ]
    expect(unsettledFacts([late, middle, early])).toEqual(expected)
    expect(unsettledFacts([early, middle, late])).toEqual(expected)
  })
})
