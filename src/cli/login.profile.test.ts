import { afterEach, describe, expect, test } from "bun:test"
import { FAKE_SID } from "../core/substack/client.testing"
import { cleanUpPaced, pacedFixture } from "../core/substack/paced-call.testing"
import { EXIT_OK } from "./command-io"
import { COOKIES, answerProfile, leaks, loginOn } from "./login.testing"

afterEach(cleanUpPaced)

/** Signs in with a profile Substack answers and gives who the command says it is. */
async function whoOf(profile: unknown): Promise<string> {
  const fixture = await pacedFixture()
  answerProfile(fixture, profile)
  const run = await loginOn(fixture, [], { readStdin: async () => COOKIES })
  expect(run.code).toBe(EXIT_OK)
  const match = /^Signed in to Substack as (.*)\. The cookies are stored for account "default"\.\n$/s.exec(run.stdout)
  expect(match).not.toBeNull()
  expect(leaks(run)).toBe(false)
  return match![1]!
}

describe("who login says it signed in", () => {
  test.each([
    ["a name and a handle", { id: 7, name: "Ada Lovelace", handle: "ada" }, "Ada Lovelace (@ada)"],
    ["a name alone", { id: 7, name: "Ada Lovelace" }, "Ada Lovelace"],
    ["a handle alone", { id: 7, handle: "ada" }, "@ada"],
    ["an id alone", { id: 7 }, "user 7"],
    ["a text id alone", { id: "u-7" }, "user u-7"],
    ["fields that are empty or not text", { id: 7, name: "", handle: 5 }, "user 7"],
    ["a name that is nothing but control characters", { id: 7, name: "\n\u0007", handle: "ada" }, "@ada"],
  ])("%s", async (_name, profile, who) => {
    expect(await whoOf(profile)).toBe(who)
  })

  test("strips control characters from what Substack sent, so no line is forged", async () => {
    const who = await whoOf({ id: 7, name: "Ada\r\n\u001b[2Jfake line", handle: "a\tda" })

    expect(who).toBe("Ada[2Jfake line (@ada)")
  })

  test("clips a name, a handle and an id to 80 characters each", async () => {
    const long = (letter: string) => letter.repeat(100)

    expect(await whoOf({ id: 7, name: long("n"), handle: long("h") })).toBe(`${"n".repeat(80)} (@${"h".repeat(80)})`)
    expect(await whoOf({ id: long("7") })).toBe(`user ${"7".repeat(80)}`)
  })

  test("clips by characters, not by UTF-16 units", async () => {
    expect(await whoOf({ id: 7, name: "🙂".repeat(100) })).toBe("🙂".repeat(80))
  })

  test("says nothing of a cookie that Substack echoed in a field", async () => {
    const who = await whoOf({ id: 7, name: `Ada ${FAKE_SID}` })

    expect(who).toBe("Ada [masked]")
  })
})
