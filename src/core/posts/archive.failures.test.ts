import { describe, expect, test } from "bun:test"
import { ToolError } from "../errors"
import { fakeCall } from "../substack/call.testing"
import { toolError } from "../substack/client.testing"
import { readArchive } from "./archive"
import { archiveArgs, archiveItem, archiveReply } from "./posts.testing"

describe("readArchive refuses before any read", () => {
  test.each([
    ["no publication", { publication: undefined }],
    ["a handle", { publication: "@secret-ann" }],
    ["an address", { publication: "127.0.0.1" }],
    ["a host with a port", { publication: "secret.example:8443" }],
    ["a URL of another scheme", { publication: "ftp://secret.substack.com" }],
    ["a blank query", { query: " \n\t " }],
    ["a query of more than 200 characters", { query: `secret${"q".repeat(200)}` }],
    ["a cursor", { cursor: "secret-cursor" }],
  ])("%s", async (_name, parts) => {
    const call = fakeCall(() => archiveReply([]))
    const error = await toolError(readArchive(archiveArgs(parts), call))
    expect(error.code).toBe("invalid_argument")
    expect(error.message).not.toContain("secret")
    expect(call.requests).toEqual([])
    expect(call.calls).toEqual([])
  })

  test("names the argument that is missing", async () => {
    const call = fakeCall(() => archiveReply([]))
    expect((await toolError(readArchive(archiveArgs({ publication: undefined }), call))).message).toBe(
      "`publication` is required by `archive`.",
    )
  })

  test("a query of exactly 200 characters is read", async () => {
    const call = fakeCall(() => archiveReply([]))
    await readArchive(archiveArgs({ query: "q".repeat(200) }), call)
    expect(call.requests).toHaveLength(1)
  })

  test("the schema refuses a publication over 300 characters and a query over 1000", () => {
    expect(() => archiveArgs({ publication: "a".repeat(301) })).toThrow()
    expect(() => archiveArgs({ query: "a".repeat(1001) })).toThrow()
  })
})

describe("readArchive with a reply it does not understand", () => {
  test.each([
    ["null", null],
    ["text", "posts"],
    ["a list", []],
    ["no posts", {}],
    ["posts that are not a list", { posts: {} }],
    ["an item that is not an object", { posts: [1] }],
    ["an item that is null", { posts: [null] }],
    ["an item that is a list", { posts: [[]] }],
    ["an item without an id", { posts: [{ title: "x" }] }],
    ["an id that is a string", { posts: [archiveItem(1, { id: "1" })] }],
    ["an id that is zero", { posts: [archiveItem(1, { id: 0 })] }],
    ["an id that is not whole", { posts: [archiveItem(1, { id: 1.5 })] }],
    ["one bad item among good ones", { posts: [archiveItem(2), { id: -1 }] }],
  ])("fails as upstream_error for %s", async (_name, reply) => {
    const call = fakeCall(() => reply)
    const error = await toolError(readArchive(archiveArgs(), call))
    expect(error.code).toBe("upstream_error")
    expect(error.message).toBe("The archive of ann.substack.com did not come back as a list of posts.")
    expect(error.details).toMatchObject({ reason: "unexpected_reply" })
  })
})

describe("readArchive with a client that fails", () => {
  test.each(["not_found", "rate_limited", "unauthenticated"] as const)("passes %s through unchanged", async (code) => {
    const failure = new ToolError(code, `made-up ${code}`, { details: { reason: "made-up" } })
    const call = fakeCall(() => {
      throw failure
    })
    expect(await toolError(readArchive(archiveArgs(), call))).toBe(failure)
  })
})
