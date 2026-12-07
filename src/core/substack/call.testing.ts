import type { SubstackCall } from "./call"
import type { SubstackClient } from "./client"

/** A `SubstackCall` that never leaves the process, with what it was asked. */
export type FakeCall = SubstackCall & {
  /** The URL of every `get`, in order. */
  requests: string[]
  /** The options of every call, in order. */
  calls: Parameters<SubstackCall>[0][]
}

/**
 * A `SubstackCall` whose client answers every `get` with `answer(url)` (which
 * may throw a `ToolError` to play a failure) and refuses anything else, and
 * that reports the label `account`.
 */
export function fakeCall(answer: (url: URL) => unknown, account = "default"): FakeCall {
  const requests: string[] = []
  const calls: FakeCall["calls"] = []
  const refuse = (): never => {
    throw new Error("A read must not use this part of the client.")
  }
  const client: SubstackClient = {
    async get(url) {
      requests.push(String(url))
      return await answer(new URL(url))
    },
    send: refuse,
    profile: refuse,
    report: () => ({ contacted: true }),
  }
  const call: SubstackCall = async (options, run) => {
    calls.push(options)
    return { account, result: await run(client) }
  }
  return Object.assign(call, { requests, calls })
}
