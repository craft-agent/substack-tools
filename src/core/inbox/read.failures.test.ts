import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { archiveItem } from "../posts/posts.testing"
import { fakeCall } from "../substack/call.testing"
import { toolError } from "../substack/client.testing"
import { inboxArgs, inboxReply } from "./inbox.testing"
import { readInbox } from "./read"

describe("readInbox with a reply it does not understand", () => {
  test.each([
    ["null", null],
    ["text", "posts"],
    ["a list", []],
    ["no posts", {}],
    ["posts that are not a list", { posts: {} }],
    ["an item that is not an object", inboxReply([1])],
    ["an item that is null", inboxReply([null])],
    ["an item that is a list", inboxReply([[]])],
    ["an item without an id", inboxReply([{ title: "x" }])],
    ["an id that is a string", inboxReply([archiveItem(1, { id: "1" })])],
    ["an id that is zero", inboxReply([archiveItem(1, { id: 0 })])],
    ["an id that is not whole", inboxReply([archiveItem(1, { id: 1.5 })])],
    ["one bad item among good ones", inboxReply([archiveItem(2), { id: -1 }])],
  ])("fails as upstream_error for %s", async (_name, reply) => {
    const call = fakeCall(() => reply)
    const error = await toolError(readInbox(inboxArgs(), call))
    expect(error.code).toBe("upstream_error")
    expect(error.message).toBe("The inbox did not come back as a list of posts.")
    expect(error.details).toMatchObject({ reason: "unexpected_reply" })
  })
})

describe("readInbox with a client that fails", () => {
  test.each(["unauthenticated", "rate_limited"] as const)("passes %s through unchanged", async (code) => {
    const failure = new ToolError(code, `made-up ${code}`, { details: { reason: "made-up" } })
    const call = fakeCall(() => {
      throw failure
    })
    expect(await toolError(readInbox(inboxArgs(), call))).toBe(failure)
  })
})
