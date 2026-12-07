import { afterEach, describe, expect, test } from "bun:test"
import { writeFile } from "node:fs/promises"
import { DAY_MS, HOUR_MS } from "../substack/pacing"
import type { PacingState } from "../substack/pacing-state"
import { COOKIES, MINUTE_MS, NOW, ago, fixture, iso, removeTempDirs } from "./read.testing"

afterEach(removeTempDirs)

const CAPS = { reads_per_hour: 3, reads_per_day: 5, writes_per_day: 2 }

type Row = {
  account: string
  rate_limited_until: string | null
  usage: Record<string, number>
  health: string
  reasons: string[]
  action: string | null
  hint: string | null
  recovery_command: string | null
}

/** The one account of a fixture whose label has usable cookies and `pacing`, read with the small caps. */
async function rowOf(pacing: Partial<PacingState>, files: { cookies?: string } = { cookies: COOKIES }): Promise<Row> {
  const h = await fixture(CAPS)
  await h.label("default", { ...files, pacing })
  const { accounts } = (await h.read()) as { accounts: Row[] }
  return accounts[0]!
}

describe("a running rate limit", () => {
  test("in the future makes the account wait until then", async () => {
    const until = iso(NOW + 20 * MINUTE_MS)
    const row = await rowOf({ rate_limited_until: until })
    expect(row).toMatchObject({
      rate_limited_until: until,
      health: "waiting",
      reasons: ["rate_limited"],
      action: "wait",
      recovery_command: null,
    })
    expect(row.hint).toContain(until)
  })

  test("in the past is not shown and leaves the account ready", async () => {
    const row = await rowOf({ rate_limited_until: iso(NOW - MINUTE_MS) })
    expect(row).toMatchObject({ rate_limited_until: null, health: "ready", reasons: [], action: null, hint: null })
  })
})

describe("usage", () => {
  test("counts the calls inside each window, one exactly a window old being out, against the caps of the options", async () => {
    const row = await rowOf({
      reads: [ago(DAY_MS), ago(DAY_MS - 1), ago(HOUR_MS), ago(HOUR_MS - 1)],
      writes: [ago(DAY_MS), ago(DAY_MS - 1)],
    })
    expect(row.usage).toEqual({
      reads_last_hour: 1,
      reads_per_hour: 3,
      reads_last_day: 3,
      reads_per_day: 5,
      writes_last_day: 1,
      writes_per_day: 2,
    })
    expect(row.health).toBe("ready")
  })

  test("the caps are the defaults without options", async () => {
    const h = await fixture()
    await h.label("default", { cookies: COOKIES })
    const { accounts } = (await h.read()) as { accounts: Row[] }
    expect(accounts[0]?.usage).toMatchObject({ reads_per_hour: 60, reads_per_day: 300, writes_per_day: 20 })
  })
})

describe("a cap on reads that is reached", () => {
  test("the hourly cap makes the account wait until usage drops below it", async () => {
    const row = await rowOf({ reads: [ago(50 * MINUTE_MS), ago(40 * MINUTE_MS), ago(30 * MINUTE_MS)] })
    expect(row).toMatchObject({ health: "waiting", reasons: ["reads_per_hour"], action: "wait" })
    expect(row.hint).toContain(iso(NOW + 10 * MINUTE_MS))
  })

  test("one read under the cap leaves the account ready", async () => {
    const row = await rowOf({ reads: [ago(50 * MINUTE_MS), ago(40 * MINUTE_MS)] })
    expect(row).toMatchObject({ health: "ready", reasons: [], action: null })
  })

  test("the daily cap alone is listed alone", async () => {
    const reads = [ago(23 * HOUR_MS), ago(22 * HOUR_MS), ago(21 * HOUR_MS), ago(20 * HOUR_MS), ago(19 * HOUR_MS)]
    const row = await rowOf({ reads })
    expect(row).toMatchObject({ health: "waiting", reasons: ["reads_per_day"], action: "wait" })
    expect(row.hint).toContain(iso(NOW + HOUR_MS))
  })

  test("both caps are listed, and the hint gives the later end", async () => {
    const reads = [ago(23 * HOUR_MS), ago(22 * HOUR_MS), ago(50 * MINUTE_MS), ago(40 * MINUTE_MS), ago(30 * MINUTE_MS)]
    const row = await rowOf({ reads })
    expect(row.reasons).toEqual(["reads_per_hour", "reads_per_day"])
    expect(row.hint).toContain(iso(NOW + HOUR_MS))
  })

  test("a rate limit comes first among the reasons, and the hint gives the latest end of all", async () => {
    const until = iso(NOW + 3 * HOUR_MS)
    const reads = [ago(50 * MINUTE_MS), ago(40 * MINUTE_MS), ago(30 * MINUTE_MS)]
    const row = await rowOf({ reads, rate_limited_until: until })
    expect(row.reasons).toEqual(["rate_limited", "reads_per_hour"])
    expect(row.hint).toContain(until)
  })
})

describe("the cap on writes", () => {
  const writes = [ago(2 * HOUR_MS), ago(HOUR_MS)]

  test("alone keeps the account ready for reading, and the hint says when writes resume", async () => {
    const row = await rowOf({ writes })
    expect(row).toMatchObject({ health: "ready", reasons: ["writes_per_day"], action: null, recovery_command: null })
    expect(row.hint).toContain("writes wait until")
    expect(row.hint).toContain(iso(NOW - 2 * HOUR_MS + DAY_MS))
  })

  test("beside a cap on reads, the account waits for the reads", async () => {
    const reads = [ago(50 * MINUTE_MS), ago(40 * MINUTE_MS), ago(30 * MINUTE_MS)]
    const row = await rowOf({ reads, writes })
    expect(row).toMatchObject({ health: "waiting", reasons: ["reads_per_hour", "writes_per_day"], action: "wait" })
    expect(row.hint).toContain(iso(NOW + 10 * MINUTE_MS))
  })
})

describe("the priority among the actions", () => {
  const waits = { rate_limited_until: iso(NOW + HOUR_MS), writes: [ago(2 * HOUR_MS), ago(HOUR_MS)] }

  test("cookies that are missing outrank every wait, and every reason is still listed in order", async () => {
    const row = await rowOf(waits, {})
    expect(row).toMatchObject({
      health: "action_needed",
      reasons: ["cookies_missing", "rate_limited", "writes_per_day"],
      action: "login",
    })
    expect(row.recovery_command).toContain("login --account default")
  })

  test("an unreadable pacing file comes after the login and before a wait", async () => {
    const h = await fixture(CAPS)
    const paths = await h.label("default", { cookies: COOKIES })
    await writeFile(paths.pacing, "not json")
    const { accounts } = (await h.read()) as { accounts: Row[] }
    expect(accounts[0]).toMatchObject({
      health: "action_needed",
      reasons: ["pacing_state_unreadable"],
      action: "repair_state",
    })

    await writeFile(paths.cookies, "", { mode: 0o600 })
    const again = ((await h.read()) as { accounts: Row[] }).accounts[0]
    expect(again).toMatchObject({
      health: "action_needed",
      reasons: ["cookies_invalid", "pacing_state_unreadable"],
      action: "login",
    })
  })
})

describe("a pacing file that cannot be read", () => {
  test("is reported for its label alone, while another label in the same call reads normally", async () => {
    const h = await fixture(CAPS)
    const broken = await h.label("broken", { cookies: COOKIES })
    await writeFile(broken.pacing, "{")
    await h.label("fine", { cookies: COOKIES, pacing: { reads: [ago(MINUTE_MS)] } })
    const { accounts } = (await h.read()) as { accounts: Row[] }

    expect(accounts[0]).toMatchObject({
      account: "broken",
      rate_limited_until: null,
      health: "action_needed",
      reasons: ["pacing_state_unreadable"],
      action: "repair_state",
      recovery_command: null,
      usage: {
        reads_last_hour: 0,
        reads_per_hour: 3,
        reads_last_day: 0,
        reads_per_day: 5,
        writes_last_day: 0,
        writes_per_day: 2,
      },
    })
    expect(accounts[0]).toMatchObject({ refused: null })
    expect(accounts[0]?.hint).toContain(broken.pacing)
    expect(accounts[1]).toMatchObject({ account: "fine", health: "ready", usage: { reads_last_hour: 1 } })
  })
})
