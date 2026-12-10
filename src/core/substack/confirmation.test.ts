import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { fakeCall } from "./call.testing"
import type { Profile } from "./client"
import { failure } from "./client-reply"
import { toolError } from "./client.testing"
import { completeConfirmation, confirmationHost, isConfirmationCode, startConfirmation } from "./confirmation"
import { membership, ownMembership, ownProfile, profileWith } from "./own-publication.testing"

const HOST = "https://ann.substack.com"

const CODE = "123456"

const START_URL = `${HOST}/api/v1/reauthenticate/start`

const COMPLETE_URL = `${HOST}/api/v1/reauthenticate/complete`

/** What a client makes of Substack's 400 to a wrong code. */
const WRONG_CODE = failure(
  "upstream_error",
  "status",
  "ann.substack.com/api/v1/reauthenticate/complete answered with status 400.",
  { status: 400 },
)

/** A fake client whose writes `play` answers. */
function playing(play: () => unknown) {
  return fakeCall(() => ({}), "default", { write: play })
}

/** Runs `startConfirmation` over a client that answers with `reply`; gives the call, to read the writes it saw. */
function started(reply: unknown) {
  const call = playing(() => reply)
  return { call, result: call({ kind: "write" }, (client) => startConfirmation(client, HOST)) }
}

/** Runs `completeConfirmation` over a client whose write `play` answers (or throws); gives the call, to read the writes it saw. */
function completed(play: () => unknown) {
  const call = playing(play)
  return { call, result: call({ kind: "write" }, (client) => completeConfirmation(client, HOST, CODE)) }
}

/** Throws what `play` is told to. */
function failing(error: unknown): () => never {
  return () => {
    throw error
  }
}

/** The `ToolError` `run` throws. */
function thrown(run: () => unknown): ToolError {
  try {
    run()
  } catch (error) {
    if (error instanceof ToolError) return error
    throw error
  }
  throw new Error("Expected a ToolError to be thrown.")
}

describe("isConfirmationCode", () => {
  test.each(["1234", "123456", "abcd-EFGH-1234", "A".repeat(16)])("%j is a code", (text) => {
    expect(isConfirmationCode(text)).toBe(true)
  })

  test.each(["", "123", "A".repeat(17), "123 456", "12_456", "12.456", "１２３４５６", "123456\n", "code!"])(
    "%j is not a code",
    (text) => {
      expect(isConfirmationCode(text)).toBe(false)
    },
  )
})

describe("confirmationHost", () => {
  const own = (profile: Record<string, unknown>) => profile as Profile

  test("is the subdomain host of the primary own publication", () => {
    expect(confirmationHost(own(ownProfile()), null)).toBe(HOST)
  })

  test("is the Substack host of a publication on its own domain, named by either", () => {
    const profile = own(profileWith([ownMembership({}, { custom_domain: "letter.example.com" })]))
    expect(confirmationHost(profile, null)).toBe(HOST)
    expect(confirmationHost(profile, "letter.example.com")).toBe(HOST)
  })

  test("is the one a name picks among several own publications", () => {
    const profile = own(profileWith([ownMembership(), membership(5), membership(6)]))
    expect(confirmationHost(profile, "letter5.substack.com")).toBe("https://letter5.substack.com")
    expect(confirmationHost(profile, "letter6.substack.com")).toBe("https://letter6.substack.com")
    expect(confirmationHost(profile, null)).toBe(HOST)
  })

  test("is Substack's own host when none is named and the account owns none", () => {
    const member = own(profileWith([membership(5, { role: "contributor" })], { primaryPublication: null }))
    expect(confirmationHost(member, null)).toBe("https://substack.com")
    expect(confirmationHost(own(profileWith([], { primaryPublication: null })), null)).toBe("https://substack.com")
  })

  test("refuses a name that is not one of the account's publications", () => {
    const error = thrown(() => confirmationHost(own(profileWith([ownMembership()])), "other.substack.com"))
    expect(error.code).toBe("not_found")
    expect(error.details).toMatchObject({ reason: "not_own_publication" })
  })

  test("refuses a publication the account is in without owning it", () => {
    const profile = own(profileWith([ownMembership(), membership(5, { role: "contributor" })]))
    const error = thrown(() => confirmationHost(profile, "letter5.substack.com"))
    expect(error.code).toBe("forbidden")
    expect(error.details).toMatchObject({ reason: "not_owner" })
  })

  test("a named publication is never replaced by Substack's own host", () => {
    const error = thrown(() => confirmationHost(own(profileWith([])), "ann.substack.com"))
    expect(error.code).toBe("not_found")
  })
})

describe("startConfirmation", () => {
  test("posts an empty object to the start of the host", async () => {
    const { call, result } = started({ method: "email" })
    await result
    expect(call.writes).toHaveLength(1)
    expect(call.writes[0]!.method).toBe("POST")
    expect(String(call.writes[0]!.url)).toBe(START_URL)
    expect(call.writes[0]!.json).toEqual({})
  })

  test.each(["email", "totp"] as const)("gives the method %s", async (method) => {
    expect((await started({ method }).result).result).toBe(method)
  })

  test.each([
    ["no method", {}],
    ["a null method", { method: null }],
    ["an empty method", { method: "" }],
  ])("gives null for %s", async (_name, reply) => {
    expect((await started(reply).result).result).toBeNull()
  })

  test.each([
    ["an unknown method", { method: "sms" }],
    ["a method that is not text", { method: 1 }],
    ["an empty reply", null],
    ["an array", [{ method: "email" }]],
    ["text", "email"],
  ])("%s is upstream_error with the reason confirmation", async (_name, reply) => {
    const error = await toolError(started(reply).result)
    expect(error.code).toBe("upstream_error")
    expect(error.details).toEqual({ reason: "confirmation" })
    expect(error.message).toBe(
      "ann.substack.com/api/v1/reauthenticate/start answered the start of the confirmation with something that is not understood.",
    )
  })

  test("a failure of the request passes through as it is", async () => {
    const refused = failure("unauthenticated", "reauthentication", "refused", { status: 403 })
    const call = playing(failing(refused))
    const error = await toolError(call({ kind: "write" }, (client) => startConfirmation(client, HOST)))
    expect(error).toBe(refused)
  })
})

describe("completeConfirmation", () => {
  test("posts the code to the complete of the host", async () => {
    const { call, result } = completed(() => ({}))
    await result
    expect(call.writes).toHaveLength(1)
    expect(call.writes[0]!.method).toBe("POST")
    expect(String(call.writes[0]!.url)).toBe(COMPLETE_URL)
    expect(call.writes[0]!.json).toEqual({ code: CODE })
  })

  test.each([
    ["an empty reply", null],
    ["an empty object", {}],
    ["success", { success: true }],
    ["an empty list of errors", { errors: [] }],
  ])("%s means the code was taken", async (_name, reply) => {
    await completed(() => reply).result
  })

  test.each([
    ["an error", { error: "Das war nicht der richtige Code.", type: "single" }],
    ["a failure", { success: false }],
    ["a list of errors", { errors: ["no"] }],
    ["text", "ok"],
    ["an array", []],
  ])("%s means it was not", async (_name, reply) => {
    const error = await toolError(completed(() => reply).result)
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "code" })
    expect(error.message).toBe("Substack did not take that code.")
  })

  test("a 400 from the client means it was not, and says nothing of the code", async () => {
    const error = await toolError(completed(failing(WRONG_CODE)).result)
    expect(error.code).toBe("invalid_argument")
    expect(error.details).toEqual({ reason: "code" })
    expect(error.message + JSON.stringify(error.details)).not.toContain(CODE)
  })

  test.each([
    ["another status", failure("upstream_error", "status", "status 422", { status: 422 })],
    ["a rate limit", failure("rate_limited", "substack", "slow down", { retry_at: "2026-12-07T01:00:00.000Z" })],
    ["an uncertain write", failure("uncertain", "status", "may have been carried out", { status: 500 })],
    ["a refused request", failure("unauthenticated", "reauthentication", "refused", { status: 403 })],
    ["a failure that is not a tool's", new TypeError("boom")],
  ])("%s passes through as it is", async (_name, failed) => {
    await expect(completed(failing(failed)).result).rejects.toBe(failed)
  })
})
