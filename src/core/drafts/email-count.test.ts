import { describe, expect, test } from "bun:test"
import { ToolError, type ErrorCode } from "../errors"
import { fakeCall } from "../substack/call.testing"
import { reauthenticationRequired } from "../substack/client-reply"
import { OWN_PUBLICATION } from "../substack/own-publication.testing"
import { emailSubscribers } from "./email-count"
import { SUMMARY_URL } from "./release.testing"

/** What `emailSubscribers` makes of the summary `answer` gives, with the URL it asked for. */
async function counted(answer: () => unknown) {
  const call = fakeCall(answer)
  const { result } = await call({ kind: "read" }, (client) => emailSubscribers(client, OWN_PUBLICATION))
  return { result, requests: call.requests }
}

/** The error `answer` makes `emailSubscribers` fail with. */
async function failedWith(answer: () => unknown): Promise<unknown> {
  return await counted(answer).then(
    () => undefined,
    (error: unknown) => error,
  )
}

describe("the number of email subscribers", () => {
  test("is the summary's `totalEmail`, from one read of the dashboard's summary", async () => {
    expect(await counted(() => ({ totalEmail: 4200, totalPaid: 3 }))).toEqual({ result: 4200, requests: [SUMMARY_URL] })
  })

  test.each([[0], [1], [Number.MAX_SAFE_INTEGER]])("accepts %p", async (total) => {
    expect((await counted(() => ({ totalEmail: total }))).result).toBe(total)
  })

  test.each([
    ["missing", {}],
    ["text", { totalEmail: "12" }],
    ["null", { totalEmail: null }],
    ["negative", { totalEmail: -1 }],
    ["not whole", { totalEmail: 1.5 }],
    ["not a safe integer", { totalEmail: 2 ** 53 }],
    ["a list", { totalEmail: [4] }],
    ["in a reply that is a list", []],
    ["in a reply that is null", null],
    ["in a reply that is text", "4200"],
  ])("is null when the number is %s", async (_name, reply) => {
    expect((await counted(() => reply)).result).toBeNull()
  })
})

describe("a summary that cannot be read", () => {
  test.each<ErrorCode>(["not_found", "forbidden", "upstream_error", "invalid_argument", "uncertain", "internal_error"])(
    "a %s failure gives null, so the release is not stopped by it",
    async (code) => {
      const result = await counted(() => {
        throw new ToolError(code, "no")
      })
      expect(result.result).toBeNull()
    },
  )

  test("a request to confirm the person gives null: only the summary asked for it", async () => {
    const result = await counted(() => {
      throw reauthenticationRequired(SUMMARY_URL, 403)
    })
    expect(result.result).toBeNull()
  })

  test.each<ErrorCode>(["unauthenticated", "rate_limited"])(
    "a %s failure is the call's own and is kept",
    async (code) => {
      const error = new ToolError(code, "stop", { details: { reason: "kept" } })
      expect(
        await failedWith(() => {
          throw error
        }),
      ).toBe(error)
    },
  )

  test("an abort is rethrown as it is, and so is any error that is not a ToolError", async () => {
    const aborted = Object.assign(new Error("aborted"), { name: "AbortError" })
    const broken = new TypeError("broken")
    for (const error of [aborted, broken]) {
      expect(
        await failedWith(() => {
          throw error
        }),
      ).toBe(error)
    }
  })
})
