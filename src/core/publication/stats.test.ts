import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { fakeCall } from "../substack/call.testing"
import { PROFILE_URL } from "../substack/client"
import { UNTRUSTED_NOTE } from "../substack/clip"
import { toolError } from "../substack/client.testing"
import { ownMembership, ownProfile, profileWith } from "../substack/own-publication.testing"
import { publicationCall, statsArgs, SUMMARY, summaryReply } from "./publication.testing"
import { publicationReadOutput } from "./schemas"
import { readStats } from "./stats"

/** Each number of the result, the key of the reply it comes from, and a value of the right type. */
const NUMBERS = [
  ["subscribers", "subscribers", 1234],
  ["email_subscribers", "totalEmail", 1100],
  ["email_subscribers_last_30_days", "totalEmailLast30Days", 42],
  ["app_subscribers", "appSubscribers", 134],
  ["app_subscribers_last_30_days", "appSubscribersLast30Days", 7],
  ["open_rate", "openRate", 48.5],
  ["open_rate_change", "openRateDiff", -1.5],
  ["pledges", "numPledges", 12],
  ["pledges_amount", "pledgesAmount", 6000],
] as const

describe("readStats", () => {
  test("asks the profile, then the summary, as one read", async () => {
    const call = publicationCall(() => summaryReply())
    const result = await readStats(statsArgs(), call)
    expect(call.requests).toEqual([PROFILE_URL, SUMMARY])
    expect(call.calls).toEqual([{ account: undefined, kind: "read" }])
    expect(result).toEqual({
      method: "stats",
      account: "default",
      publication: { name: "Ann's Letter", host: "ann.substack.com", role: "admin" },
      stats: {
        subscribers: 1234,
        email_subscribers: 1100,
        email_subscribers_last_30_days: 42,
        app_subscribers: 134,
        app_subscribers_last_30_days: 7,
        open_rate: 48.5,
        open_rate_change: -1.5,
        pledges: 12,
        pledges_amount: 6000,
        pledge_currency: "usd",
        bestseller: false,
      },
      note: UNTRUSTED_NOTE,
    })
  })

  test("a custom domain does not change the host that is asked", async () => {
    const profile = profileWith([ownMembership({}, { custom_domain: "www.ann.example" })])
    const call = publicationCall(() => summaryReply(), profile)
    const result = await readStats(statsArgs(), call)
    expect(call.requests).toEqual([PROFILE_URL, SUMMARY])
    expect(result.publication.host).toBe("www.ann.example")
  })

  test("passes the account to the call and returns the label that was used", async () => {
    const call = publicationCall(() => summaryReply(), ownProfile(), "work")
    const result = await readStats(statsArgs({ account: "work" }), call)
    expect(call.calls).toEqual([{ account: "work", kind: "read" }])
    expect(result.account).toBe("work")
  })

  test("the result parses with the output schema", async () => {
    const result = await readStats(
      statsArgs(),
      publicationCall(() => summaryReply()),
    )
    expect(publicationReadOutput.safeParse(result).success).toBe(true)
  })

  test("reads nothing of the launch checklist or other keys it does not know", async () => {
    const reply = summaryReply({ publication_launch_checklist: { subscribers: 9 }, extra: 1 })
    const { stats } = await readStats(
      statsArgs(),
      publicationCall(() => reply),
    )
    expect(stats.subscribers).toBe(1234)
    expect(Object.keys(stats)).toHaveLength(11)
  })
})

describe("readStats's fields", () => {
  test.each(NUMBERS)("%s comes from %s", async (name, key, value) => {
    const { stats } = await readStats(
      statsArgs(),
      publicationCall(() => summaryReply({ [key]: value })),
    )
    expect(stats[name]).toBe(value)
  })

  test.each(NUMBERS)("%s is null when %s is absent or of another type", async (name, key) => {
    for (const other of [undefined, null, "12", true, {}, []]) {
      const { stats } = await readStats(
        statsArgs(),
        publicationCall(() => summaryReply({ [key]: other })),
      )
      expect(stats[name]).toBeNull()
    }
  })

  test("a number of zero is a number, not a missing one", async () => {
    const { stats } = await readStats(
      statsArgs(),
      publicationCall(() => summaryReply({ subscribers: 0 })),
    )
    expect(stats.subscribers).toBe(0)
  })

  test.each([
    ["usd", "usd"],
    ["  U\n S D ", "U S D"],
    ["x".repeat(25), "x".repeat(10)],
    ["é".repeat(10), "é".repeat(10)],
    ["", null],
    ["  \n ", null],
    [5, null],
    [null, null],
    [undefined, null],
  ])("pledge_currency %p is %p", async (value, expected) => {
    const { stats } = await readStats(
      statsArgs(),
      publicationCall(() => summaryReply({ pledgeCurrency: value })),
    )
    expect(stats.pledge_currency).toBe(expected)
  })

  test.each([
    [true, true],
    [false, false],
    ["true", null],
    [1, null],
    [null, null],
    [undefined, null],
  ])("bestseller %p is %p", async (value, expected) => {
    const { stats } = await readStats(
      statsArgs(),
      publicationCall(() => summaryReply({ isBestseller: value })),
    )
    expect(stats.bestseller).toBe(expected)
  })

  test("a reply with no keys gives eleven nulls", async () => {
    const { stats } = await readStats(
      statsArgs(),
      publicationCall(() => ({})),
    )
    expect(Object.values(stats)).toHaveLength(11)
    expect(Object.values(stats).every((value) => value === null)).toBe(true)
  })
})

describe("readStats's failures", () => {
  test.each([
    ["null", null],
    ["text", "summary"],
    ["a number", 5],
    ["a list", []],
  ])("a reply that is %s is an upstream_error naming the publication", async (_name, reply) => {
    const call = publicationCall(() => reply)
    const error = await toolError(readStats(statsArgs(), call))
    expect(error.code).toBe("upstream_error")
    expect(error.details).toEqual({ reason: "unexpected_reply" })
    expect(error.message).toContain("ann.substack.com")
    expect(call.requests).toEqual([PROFILE_URL, SUMMARY])
  })

  test.each([{ limit: 5 }, { cursor: "x" }])(
    "refuses %o, which `stats` does not take, before any request",
    async (parts) => {
      const call = publicationCall(() => summaryReply())
      const error = await toolError(readStats(statsArgs(parts), call))
      expect(error.code).toBe("invalid_argument")
      expect(error.message).toContain("is not an argument of `stats`")
      expect(call.requests).toEqual([])
      expect(call.calls).toEqual([])
    },
  )

  test("a ToolError of the summary passes through, after the profile", async () => {
    const failure = new ToolError("not_found", "gone")
    const call = publicationCall(() => {
      throw failure
    })
    expect(await toolError(readStats(statsArgs(), call))).toBe(failure)
    expect(call.requests).toEqual([PROFILE_URL, SUMMARY])
  })

  test("a ToolError of the profile passes through, and the summary is not asked for", async () => {
    const failure = new ToolError("unauthenticated", "no session")
    const call = fakeCall(() => {
      throw failure
    })
    expect(await toolError(readStats(statsArgs(), call))).toBe(failure)
    expect(call.requests).toEqual([PROFILE_URL])
  })
})
