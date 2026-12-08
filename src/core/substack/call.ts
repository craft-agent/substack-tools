import { ToolError } from "../errors"
import { requireRuntime, type ToolRuntime } from "../runtime"
import type { ToolContext } from "../tool"
import type { SubstackClient } from "./client"
import { cookieVariable, readCookies, type Cookies } from "./cookies"
import { pickLabel, type LabelPaths } from "./labels"
import type { Outbox } from "./outbox"
import { pacedCall, type PacedCallOptions } from "./paced-call"
import { paceSettings, type CallKind } from "./pacing"

/**
 * `callSubstack` bound to a call's context: what a tool takes, so a test can give it a fake. `run`
 * gets the client and the label's outbox, which only a call that writes opens a ledger in.
 */
export type SubstackCall = <T>(
  options: { account?: string; kind: CallKind },
  run: (client: SubstackClient, outbox: Outbox) => Promise<T>,
) => Promise<{ account: string; result: T }>

/** What the caller of a tool call may replace: the waiting, the lock's patience and the connections, in tests. */
export type CallOverrides = Pick<PacedCallOptions<unknown>, "sleep" | "lockWaitMs" | "connect" | "lookup">

/** What the tools are in this module's messages. */
const CALLS_SUBJECT = "Substack calls"

/** POSIX shell quoting: the word stays one argument, whatever the path holds. */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

/** The command a person runs to store an account's cookies, for messages and `details.recovery_command`. */
export function loginCommand(cli: string, stateDir: string, label: string): string {
  return `${cli} login --account ${label} --state-dir ${shellQuote(stateDir)}`
}

/** The sentence that tells what to do about cookies that are missing, invalid or refused. */
function recoverySentence(command: string): string {
  return ` A person runs \`${command}\` in a terminal to store new cookies; never ask for cookies in a conversation.`
}

/** A copy of `error` with `details` added to its own, which a new `ToolError` freezes anew. */
function withDetails(error: ToolError, message: string, details: Record<string, string>): ToolError {
  return new ToolError(error.code, message, { cause: error, details: { ...error.details, ...details } })
}

/** What an error that leaves `callSubstack` becomes: a missing or refused session names the account and the command that fixes it. */
function withRecovery(error: unknown, command: string, label: string): unknown {
  if (!(error instanceof ToolError) || error.code !== "unauthenticated") return error
  return withDetails(error, `${error.message}${recoverySentence(command)}`, {
    recovery_command: command,
    account: label,
  })
}

/** The cookies of the account, with the failures of reading them named after it. */
async function accountCookies(runtime: ToolRuntime, paths: LabelPaths, command: string): Promise<Cookies> {
  try {
    return await readCookies({ paths, variable: cookieVariable(runtime.envPrefix, paths.label), env: runtime.env })
  } catch (error) {
    if (error instanceof ToolError && error.code === "forbidden") {
      throw withDetails(error, error.message, { account: paths.label })
    }
    throw withRecovery(error, command, paths.label)
  }
}

/**
 * What a tool calls to reach Substack: picks the account (`account`, or the
 * only one), takes its cookies and runs `run` through its pacing as one call of
 * `kind` (see `pacedCall`); `run` gets the client and the label's outbox, which
 * is for a call that writes. Returns the label that was used with `run`'s
 * result. Nothing is locked, waited for or counted when there is no account or
 * no usable cookies.
 *
 * An `unauthenticated` failure from any step, whether the cookies are missing,
 * invalid or refused, now or earlier, is rethrown with the same code and
 * details, plus `account`, `recovery_command` and a sentence in the message
 * telling a person what to run. A cookie file that cannot be read keeps its
 * `forbidden` and gains `account`. Every other error passes through unchanged.
 */
export async function callSubstack<T>(
  ctx: ToolContext,
  options: { account?: string; kind: CallKind },
  run: (client: SubstackClient, outbox: Outbox) => Promise<T>,
  overrides: CallOverrides = {},
): Promise<{ account: string; result: T }> {
  const { runtime, stateDir } = requireRuntime(ctx, CALLS_SUBJECT)
  const paths = await pickLabel(stateDir, options.account)
  const command = loginCommand(runtime.cli, stateDir, paths.label)
  const cookies = await accountCookies(runtime, paths, command)
  try {
    const result = await pacedCall({
      paths,
      cookies,
      kind: options.kind,
      settings: paceSettings(ctx.options),
      run,
      now: runtime.now,
      signal: ctx.signal,
      ...overrides,
    })
    return { account: paths.label, result }
  } catch (error) {
    throw withRecovery(error, command, paths.label)
  }
}

/** The `SubstackCall` of a tool call's context, with `overrides` for what a test replaces. */
export function substackCall(ctx: ToolContext, overrides: CallOverrides = {}): SubstackCall {
  return (options, run) => callSubstack(ctx, options, run, overrides)
}
