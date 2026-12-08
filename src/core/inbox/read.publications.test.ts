import { describe, expect, test } from "bun:test"
import { archiveItem } from "../posts/posts.testing"
import { fakeCall } from "../substack/call.testing"
import { inboxArgs, inboxPublication, inboxReply } from "./inbox.testing"
import { readInbox } from "./read"

/** The first post of the page the reply gives. */
async function firstPost(reply: unknown) {
  const [post] = (
    await readInbox(
      inboxArgs(),
      fakeCall(() => reply),
    )
  ).posts
  return post!
}

describe("readInbox names the publication of a post", () => {
  test("by its subdomain", async () => {
    const reply = inboxReply([archiveItem(1)], {
      publications: [inboxPublication(99, { name: "Ann", subdomain: "ann" })],
    })
    expect(await firstPost(reply)).toMatchObject({ publication_name: "Ann", publication: "ann.substack.com" })
  })

  test("by its own domain when it has one", async () => {
    const publication = inboxPublication(99, { subdomain: "ann", custom_domain: "www.Lenny.example" })
    expect(await firstPost(inboxReply([archiveItem(1)], { publications: [publication] }))).toMatchObject({
      publication: "www.lenny.example",
    })
  })

  test("picking the publication by id among several", async () => {
    const publications = [
      inboxPublication(1),
      inboxPublication(2, { name: "Two", subdomain: "two" }),
      inboxPublication(3),
    ]
    const reply = inboxReply([archiveItem(1, { publication_id: 2 })], { publications })
    expect(await firstPost(reply)).toMatchObject({ publication_name: "Two", publication: "two.substack.com" })
  })

  test("with nulls for a publication missing from the list", async () => {
    const reply = inboxReply([archiveItem(1, { publication_id: 5 })])
    expect(await firstPost(reply)).toMatchObject({ publication_name: null, publication: null, clipped: [] })
  })

  test("with nulls for a post without a publication id", async () => {
    const reply = inboxReply([archiveItem(1, { publication_id: undefined })])
    expect(await firstPost(reply)).toMatchObject({ publication_name: null, publication: null })
  })

  test.each([
    ["absent", undefined],
    ["null", null],
    ["not a list", {}],
  ])("with nulls when publications is %s", async (_name, publications) => {
    const reply = inboxReply([archiveItem(1)], { publications })
    expect(await firstPost(reply)).toMatchObject({ publication_name: null, publication: null })
  })

  test("skips a publication entry it does not understand and keeps the others", async () => {
    const publications = [null, "x", { name: "No id" }, { id: 0 }, inboxPublication(99)]
    expect(await firstPost(inboxReply([archiveItem(1)], { publications }))).toMatchObject({
      publication_name: "Newsletter 99",
    })
  })

  test.each([
    ["is not a host", "not a host"],
    ["is an address", "127.0.0.1"],
    ["has a port", "ann.example:8443"],
    ["is not text", 7],
  ])("falls back to the subdomain when custom_domain %s", async (_name, customDomain) => {
    const publication = inboxPublication(99, { subdomain: "ann", custom_domain: customDomain })
    expect(await firstPost(inboxReply([archiveItem(1)], { publications: [publication] }))).toMatchObject({
      publication: "ann.substack.com",
    })
  })

  test("with no host when neither the domain nor the subdomain is understood", async () => {
    const publication = inboxPublication(99, { subdomain: "no host", custom_domain: "@person" })
    expect(await firstPost(inboxReply([archiveItem(1)], { publications: [publication] }))).toMatchObject({
      publication_name: "Newsletter 99",
      publication: null,
    })
  })

  test("with no name when the name is blank or not text", async () => {
    for (const name of ["  \n ", 7, null]) {
      const publication = inboxPublication(99, { name })
      const post = await firstPost(inboxReply([archiveItem(1)], { publications: [publication] }))
      expect(post.publication_name).toBeNull()
      expect(post.clipped).toEqual([])
    }
  })

  test("folds the name to one line, cuts it at 100 code points and says so in clipped", async () => {
    const name = `${"a ".repeat(10)}\n${"é".repeat(120)}`
    const publication = inboxPublication(99, { name })
    const post = await firstPost(
      inboxReply([archiveItem(1, { title: "t".repeat(400) })], { publications: [publication] }),
    )
    expect(Array.from(post.publication_name!)).toHaveLength(100)
    expect(post.publication_name).toStartWith("a a a a a a a a a a é")
    expect(post.clipped).toEqual(["title", "publication_name"])
  })

  test("a name of exactly 100 code points is not cut", async () => {
    const publication = inboxPublication(99, { name: "b".repeat(100) })
    const post = await firstPost(inboxReply([archiveItem(1)], { publications: [publication] }))
    expect(post.publication_name).toBe("b".repeat(100))
    expect(post.clipped).toEqual([])
  })
})
