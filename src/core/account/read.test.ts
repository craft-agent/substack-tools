import { afterEach, describe, expect, test } from "bun:test"
import { loginCommand } from "../substack/call"
import { annotations, invoke, selectTools } from "../tool"
import { substackAccountRead } from "./read"
import type { AccountRow } from "./schemas"
import { CLI, COOKIES, fixture, readyFixture, removeTempDirs, snapshot } from "./read.testing"

afterEach(removeTempDirs)

const READY_ROW: AccountRow = {
  account: "default",
  cookies: { source: "file", status: "available" },
  refused: null,
  rate_limited_until: null,
  usage: {
    reads_last_hour: 0,
    reads_per_hour: 60,
    reads_last_day: 0,
    reads_per_day: 300,
    writes_last_day: 0,
    writes_per_day: 20,
  },
  unsettled_writes: [],
  unsettled_writes_total: 0,
  health: "ready",
  reasons: [],
  action: null,
  hint: null,
  recovery_command: null,
}

describe("substack_account_read", () => {
  test("is a read tool of the account toolset that stays on in read-only mode", () => {
    expect(substackAccountRead.id).toBe("substack_account_read")
    expect(substackAccountRead.toolset).toBe("account")
    expect(annotations(substackAccountRead)).toMatchObject({ readOnlyHint: true, idempotentHint: true })
    const toolsets = { names: ["account"], defaults: ["account"] }
    expect(selectTools([substackAccountRead], { read_only: true }, toolsets)).toEqual([substackAccountRead])
  })

  test("without a label reports no account, not an error", async () => {
    const h = await fixture()
    expect(await h.read()).toEqual({ accounts: [] })
  })

  test("a label with cookies in a file and nothing counted is ready, with the default caps", async () => {
    const h = await readyFixture()
    expect(await h.read()).toEqual({ accounts: [READY_ROW] })
  })

  test("reports several labels sorted, each by its own state", async () => {
    const h = await fixture()
    await h.label("work", { cookies: COOKIES })
    await h.label("alpha")
    await h.label("default", { cookies: COOKIES })
    const { accounts } = (await h.read()) as { accounts: { account: string; cookies: { status: string } }[] }
    expect(accounts.map((row) => [row.account, row.cookies.status])).toEqual([
      ["alpha", "missing"],
      ["default", "available"],
      ["work", "available"],
    ])
  })

  test("`account` reports only that label", async () => {
    const h = await fixture()
    await h.label("alpha")
    await h.label("default", { cookies: COOKIES })
    const { accounts } = (await h.read({ account: "default" })) as { accounts: unknown[] }
    expect(accounts).toEqual([READY_ROW])
  })

  test("an unknown label fails not_found and an invalid one invalid_argument", async () => {
    const h = await readyFixture()
    await expect(h.read({ account: "other" })).rejects.toMatchObject({ code: "not_found" })
    await expect(h.read({ account: "Not A Label" })).rejects.toMatchObject({ code: "invalid_argument" })
  })

  test("refuses an argument it does not know", async () => {
    const h = await readyFixture()
    await expect(h.read({ label: "default" })).rejects.toMatchObject({ code: "invalid_argument" })
  })

  test("the recovery command is the login command of the label, and only when a login is the step", async () => {
    const h = await fixture()
    await h.label("alpha")
    await h.label("default", { cookies: COOKIES })
    const { accounts } = (await h.read()) as { accounts: { account: string; recovery_command: string | null }[] }
    expect(accounts[0]?.recovery_command).toBe(loginCommand(CLI, h.stateDir, "alpha"))
    expect(accounts[1]?.recovery_command).toBeNull()
  })

  test("fails as internal_error without a runtime", async () => {
    const h = await readyFixture()
    const bare = { cwd: h.stateDir, stateDir: h.stateDir }
    await expect(invoke(substackAccountRead, {}, bare)).rejects.toMatchObject({ code: "internal_error" })
  })

  test("writes nothing to the state directory", async () => {
    const h = await readyFixture()
    await h.label("work")
    const before = await snapshot(h.stateDir)
    await h.read()
    await h.read({ account: "work" })
    expect(await snapshot(h.stateDir)).toEqual(before)
  })
})
