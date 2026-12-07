import { afterEach, describe, expect, test } from "bun:test"
import { symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { cookieVariable } from "../substack/cookies"
import {
  COOKIES,
  ENV_PREFIX,
  FINGERPRINT,
  LLI,
  NOW,
  OTHER_FINGERPRINT,
  SID,
  fixture,
  iso,
  removeTempDirs,
  ago,
  MINUTE_MS,
} from "./read.testing"

afterEach(removeTempDirs)

type Row = {
  cookies: { source: string | null; status: string }
  refused: { at: string; error: string | null } | null
  reasons: string[]
  action: string | null
  hint: string | null
}

async function only(h: Awaited<ReturnType<typeof fixture>>): Promise<Row> {
  const { accounts } = (await h.read()) as { accounts: Row[] }
  expect(accounts).toHaveLength(1)
  return accounts[0]!
}

const VARIABLE = cookieVariable(ENV_PREFIX, "default")

describe("the cookies of a label", () => {
  test("a variable that holds the session is available from the variable, and the file is not needed", async () => {
    const h = await fixture()
    await h.label("default")
    h.env[VARIABLE] = COOKIES
    expect((await only(h)).cookies).toEqual({ source: "variable", status: "available" })
  })

  test("a variable without the session cookie is invalid from the variable, even beside a good file", async () => {
    const h = await fixture()
    await h.label("default", { cookies: COOKIES })
    h.env[VARIABLE] = "substack.lli=onlythelli0123456789"
    const row = await only(h)
    expect(row.cookies).toEqual({ source: "variable", status: "invalid" })
    expect(row).toMatchObject({ reasons: ["cookies_invalid"], action: "login" })
  })

  test("a file of mode 600 is available from the file", async () => {
    const h = await fixture()
    await h.label("default", { cookies: COOKIES, mode: 0o600 })
    expect((await only(h)).cookies).toEqual({ source: "file", status: "available" })
  })

  test("neither a variable nor a file is missing, with no source", async () => {
    const h = await fixture()
    await h.label("default")
    const row = await only(h)
    expect(row.cookies).toEqual({ source: null, status: "missing" })
    expect(row).toMatchObject({ reasons: ["cookies_missing"], action: "login" })
  })

  test("a file of mode 644 is unreadable from the file, and the hint says to fix it", async () => {
    const h = await fixture()
    await h.label("default", { cookies: COOKIES, mode: 0o644 })
    const row = await only(h)
    expect(row.cookies).toEqual({ source: "file", status: "unreadable" })
    expect(row).toMatchObject({ reasons: ["cookies_unreadable"], action: "login" })
    expect(row.hint).toContain("mode 600")
  })

  test("a link in place of the file is unreadable", async () => {
    const h = await fixture()
    const paths = await h.label("default")
    await writeFile(join(paths.dir, "elsewhere"), COOKIES, { mode: 0o600 })
    await symlink(join(paths.dir, "elsewhere"), paths.cookies)
    expect((await only(h)).cookies).toEqual({ source: "file", status: "unreadable" })
  })

  test("a file without the session cookie is invalid from the file", async () => {
    const h = await fixture()
    await h.label("default", { cookies: "substack.lli=onlythelli0123456789" })
    const row = await only(h)
    expect(row.cookies).toEqual({ source: "file", status: "invalid" })
    expect(row).toMatchObject({ reasons: ["cookies_invalid"], action: "login" })
  })
})

describe("the refusal Substack remembered", () => {
  const refused = (fingerprint: string, error: string | null) => ({
    refused: { fingerprint, error, at: iso(ago(5 * MINUTE_MS)) },
  })

  test("is shown while it is the one of the cookies now available, and asks for a login", async () => {
    const h = await fixture()
    await h.label("default", { cookies: COOKIES, pacing: refused(FINGERPRINT, "session ended") })
    const row = await only(h)
    expect(row.refused).toEqual({ at: iso(NOW - 5 * MINUTE_MS), error: "session ended" })
    expect(row).toMatchObject({ reasons: ["session_refused"], action: "login" })
  })

  test("is hidden when it was stored for other cookies", async () => {
    const h = await fixture()
    await h.label("default", { cookies: COOKIES, pacing: refused(OTHER_FINGERPRINT, "session ended") })
    const row = await only(h)
    expect(row).toMatchObject({ refused: null, reasons: [], action: null })
  })

  test("is hidden while the cookies are not available, so the fingerprint is never compared", async () => {
    const h = await fixture()
    await h.label("default", { pacing: refused(FINGERPRINT, "session ended") })
    expect((await only(h)).refused).toBeNull()
  })

  test("keeps no text as null", async () => {
    const h = await fixture()
    await h.label("default", { cookies: COOKIES, pacing: refused(FINGERPRINT, null) })
    expect((await only(h)).refused?.error).toBeNull()
  })

  test("has the cookies' values masked out of its text, and is clipped to 200 characters", async () => {
    const h = await fixture()
    const text = `bad ${SID} and ${LLI} ${"x".repeat(300)}`
    await h.label("default", { cookies: COOKIES, pacing: refused(FINGERPRINT, text) })
    const error = (await only(h)).refused?.error ?? ""
    expect(error).not.toContain(SID)
    expect(error).not.toContain(LLI)
    expect(error.startsWith("bad [masked] and [masked] ")).toBe(true)
    expect(Array.from(error)).toHaveLength(200)
  })

  test("no result holds a cookie value or a fingerprint", async () => {
    const h = await fixture()
    await h.label("default", { cookies: COOKIES, pacing: refused(FINGERPRINT, `it said ${SID}`) })
    await h.label("work", { cookies: COOKIES, pacing: refused(OTHER_FINGERPRINT, `it said ${SID}`) })
    const text = JSON.stringify(await h.read())
    for (const secret of [SID, LLI, COOKIES, FINGERPRINT, OTHER_FINGERPRINT]) expect(text).not.toContain(secret)
  })
})
