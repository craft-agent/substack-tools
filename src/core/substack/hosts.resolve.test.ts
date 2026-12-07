import { afterEach, describe, expect, test } from "bun:test"
import { connect, createServer, type LookupFunction, type Server } from "node:net"
import { type Lookup, type ResolvedAddress, pinnedLookup, resolvePublicHost } from "./hosts"

const GOOGLE_DNS: ResolvedAddress = { address: "8.8.8.8", family: 4 }
const CLOUDFLARE_DNS: ResolvedAddress = { address: "1.1.1.1", family: 4 }
const CLOUDFLARE_V6: ResolvedAddress = { address: "2606:4700:4700::1111", family: 6 }
const LOOPBACK: ResolvedAddress = { address: "127.0.0.1", family: 4 }

/** A fake lookup that answers with `found` and records the names it was asked. */
function answering(found: readonly ResolvedAddress[]): { lookup: Lookup; asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    lookup: async (host) => {
      asked.push(host)
      return found
    },
  }
}

describe("resolvePublicHost", () => {
  test.each([
    ["8.8.8.8", "address"],
    ["[::1]", "address"],
    ["intranet", "no_dot"],
    ["", "no_dot"],
    ["printer.local", "local_suffix"],
    ["localhost", "local_suffix"],
  ] as const)("%p is refused as %p without a lookup", async (host, reason) => {
    const fake = answering([GOOGLE_DNS])
    expect(await resolvePublicHost(host, fake.lookup)).toEqual({ ok: false, reason })
    expect(fake.asked).toEqual([])
  })

  test("asks once, with the normalized name", async () => {
    const fake = answering([GOOGLE_DNS])
    await resolvePublicHost("Blog.Example.COM.", fake.lookup)
    expect(fake.asked).toEqual(["blog.example.com"])
  })

  test("a rejected lookup is unresolved, and is not retried", async () => {
    let calls = 0
    const lookup: Lookup = async () => {
      calls += 1
      throw Object.assign(new Error("not found"), { code: "ENOTFOUND" })
    }
    expect(await resolvePublicHost("example.com", lookup)).toEqual({ ok: false, reason: "unresolved" })
    expect(calls).toBe(1)
  })

  test("a lookup that throws synchronously is unresolved", async () => {
    const lookup: Lookup = () => {
      throw new Error("broken")
    }
    expect(await resolvePublicHost("example.com", lookup)).toEqual({ ok: false, reason: "unresolved" })
  })

  test("an empty answer is unresolved", async () => {
    expect(await resolvePublicHost("example.com", answering([]).lookup)).toEqual({ ok: false, reason: "unresolved" })
  })

  test("all public addresses are returned in the order given", async () => {
    const result = await resolvePublicHost("example.com", answering([CLOUDFLARE_V6, GOOGLE_DNS, CLOUDFLARE_DNS]).lookup)
    expect(result).toEqual({ ok: true, addresses: [CLOUDFLARE_V6, GOOGLE_DNS, CLOUDFLARE_DNS] })
  })

  test("duplicates are removed and the first of each stays", async () => {
    const result = await resolvePublicHost(
      "example.com",
      answering([GOOGLE_DNS, CLOUDFLARE_DNS, { ...GOOGLE_DNS }, CLOUDFLARE_DNS]).lookup,
    )
    expect(result).toEqual({ ok: true, addresses: [GOOGLE_DNS, CLOUDFLARE_DNS] })
  })

  test.each([
    [[LOOPBACK]],
    [[GOOGLE_DNS, LOOPBACK]],
    [[LOOPBACK, GOOGLE_DNS]],
    [[GOOGLE_DNS, { address: "::ffff:8.8.8.8", family: 6 }]],
    [[CLOUDFLARE_V6, { address: "fe80::1", family: 6 }]],
  ] as const)("one address that is not public refuses the whole host: %j", async (found) => {
    expect(await resolvePublicHost("example.com", answering(found).lookup)).toEqual({
      ok: false,
      reason: "private_address",
    })
  })
})

/** Calls `lookup` the way Node does and returns the callback's arguments, and whether it ran synchronously. */
function callLookup(
  lookup: LookupFunction,
  options: Parameters<LookupFunction>[1],
): Promise<{ args: unknown[]; sync: boolean }> {
  return new Promise((resolve) => {
    let returned = false
    lookup("ignored.example", options, (...args) => resolve({ args, sync: !returned }))
    returned = true
  })
}

describe("pinnedLookup", () => {
  test("answers with every address when `all` is true", async () => {
    const { args } = await callLookup(pinnedLookup([GOOGLE_DNS, CLOUDFLARE_V6]), { all: true })
    expect(args).toEqual([null, [GOOGLE_DNS, CLOUDFLARE_V6]])
  })

  test("answers with the first address when `all` is absent", async () => {
    const { args } = await callLookup(pinnedLookup([GOOGLE_DNS, CLOUDFLARE_V6]), {})
    expect(args).toEqual([null, "8.8.8.8", 4])
  })

  test("family 6 falls back to the first address when only IPv4 exists", async () => {
    const { args } = await callLookup(pinnedLookup([GOOGLE_DNS, CLOUDFLARE_DNS]), { family: 6 })
    expect(args).toEqual([null, "8.8.8.8", 4])
  })

  test.each([
    [6, "2606:4700:4700::1111", 6],
    [4, "8.8.8.8", 4],
    ["IPv6", "2606:4700:4700::1111", 6],
    ["IPv4", "8.8.8.8", 4],
    [0, "8.8.8.8", 4],
  ] as const)("family %p picks %p when both exist", async (family, address, resolvedFamily) => {
    const { args } = await callLookup(pinnedLookup([GOOGLE_DNS, CLOUDFLARE_V6]), { family })
    expect(args).toEqual([null, address, resolvedFamily])
  })

  test("never asks the callback synchronously", async () => {
    const lookup = pinnedLookup([GOOGLE_DNS])
    expect((await callLookup(lookup, { all: true })).sync).toBe(false)
    expect((await callLookup(lookup, {})).sync).toBe(false)
    expect((await callLookup(pinnedLookup([]), {})).sync).toBe(false)
  })

  test.each([[{ all: true }], [{}]])("an empty list fails as ENOTFOUND with %j", async (options) => {
    const { args } = await callLookup(pinnedLookup([]), options)
    const error = args[0] as NodeJS.ErrnoException
    expect(error).toBeInstanceOf(Error)
    expect(error.code).toBe("ENOTFOUND")
  })

  test("hands out copies, so a caller cannot change what is pinned", async () => {
    const lookup = pinnedLookup([GOOGLE_DNS])
    const first = (await callLookup(lookup, { all: true })).args[1] as ResolvedAddress[]
    first[0]!.address = "127.0.0.1"
    expect((await callLookup(lookup, { all: true })).args).toEqual([null, [GOOGLE_DNS]])
  })

  describe("with a real connection", () => {
    let server: Server | undefined

    afterEach(() => {
      server?.close()
      server = undefined
    })

    test("connects to the pinned address whatever the name is", async () => {
      const reached = new Promise<void>((resolve) => {
        server = createServer((socket) => {
          socket.end("hello")
          resolve()
        })
      })
      await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve))
      const address = server!.address()
      if (address === null || typeof address === "string") throw new Error("no port")

      const socket = connect({ host: "name.invalid", port: address.port, lookup: pinnedLookup([LOOPBACK]) })
      const received = new Promise<string>((resolve, reject) => {
        let data = ""
        socket.on("data", (chunk) => (data += chunk))
        socket.on("end", () => resolve(data))
        socket.on("error", reject)
      })

      await reached
      expect(await received).toBe("hello")
    })
  })
})
