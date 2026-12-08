import type { SubstackCall } from "./call"
import { PROFILE_URL, type Profile, type SubstackClient } from "./client"

/** One request that changes something, as a fake client was asked to send it: a JSON one has `json` (when it had a body), a form one has `form`. */
export type FakeWrite = { method: string; url: URL; json?: unknown; form?: Readonly<Record<string, string>> }

/** A `SubstackCall` that never leaves the process, with what it was asked. */
export type FakeCall = SubstackCall & {
  /** The URL of every `get` and of every `profile`, in order. */
  requests: string[]
  /** The options of every call, in order. */
  calls: Parameters<SubstackCall>[0][]
  /** Every `send` and `sendForm`, in order. */
  writes: FakeWrite[]
}

/**
 * A `SubstackCall` whose client answers every `get` with `answer(url)` (which
 * may throw a `ToolError` to play a failure), and its `profile` with
 * `answer(new URL(PROFILE_URL))`, and reports the label `account`. With
 * `write`, `send` and `sendForm` record the request and answer with
 * `write(request)` (which may throw a `ToolError` too); without it they
 * refuse. The client's report says it wrote once a write was recorded.
 */
export function fakeCall(
  answer: (url: URL) => unknown,
  account = "default",
  write?: (request: FakeWrite) => unknown,
): FakeCall {
  const requests: string[] = []
  const calls: FakeCall["calls"] = []
  const writes: FakeWrite[] = []
  const play = async (request: FakeWrite): Promise<unknown> => {
    if (write === undefined) throw new Error("A read must not use this part of the client.")
    writes.push(request)
    return await write(request)
  }
  const client: SubstackClient = {
    async get(url) {
      requests.push(String(url))
      return await answer(new URL(url))
    },
    send: (method, url, json) => play({ method, url: new URL(url), ...(json !== undefined && { json }) }),
    sendForm: (url, form) => play({ method: "POST", url: new URL(url), form }),
    async profile() {
      requests.push(PROFILE_URL)
      return (await answer(new URL(PROFILE_URL))) as Profile
    },
    report: () => ({ contacted: true, wrote: writes.length > 0 }),
  }
  const call: SubstackCall = async (options, run) => {
    calls.push(options)
    return { account, result: await run(client) }
  }
  return Object.assign(call, { requests, calls, writes })
}
