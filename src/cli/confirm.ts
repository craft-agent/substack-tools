import type { ToolContext, ToolOptions } from "../core"
import { callSubstack } from "../core/substack/call"
import type { SubstackClient } from "../core/substack/client"
import {
  completeConfirmation,
  confirmationHost,
  isConfirmationCode,
  isRefusedCode,
  startConfirmation,
  type ConfirmationMethod,
} from "../core/substack/confirmation"
import { DEFAULT_LABEL } from "../core/substack/labels"
import { namedPublication } from "../core/substack/own-publication"
import { createToolRuntime } from "../entry/runtime"
import {
  ACCOUNT_FLAG,
  STATE_DIR_FLAG,
  commandLabel,
  handleCommandError,
  parseFlagArgs,
  printCommandError,
  resolveCommandPacing,
  usageError,
} from "./command-args"
import { EXIT_FAILED, EXIT_OK, throwIfCancelled } from "./command-io"
import type { LoginIo } from "./login"

const PUBLICATION_FLAG = "--publication"

const USAGE = `Confirm accepts only ${ACCOUNT_FLAG}, ${PUBLICATION_FLAG} and ${STATE_DIR_FLAG}; the code is read from standard input, never from an argument.`

/** The most codes a person may type in one run on a terminal; a pipe holds one. */
const MAX_TRIES = 3

const NO_CODE = "No code was given, so nothing was sent."

const NOT_A_CODE = "That is not a code"

const NOT_TAKEN = "Substack did not take that code"

const TRIES_USED_UP = "Substack did not take the code. Run the command again for a new one."

/** What `confirm` needs: what `login` needs, since the code is read from standard input as the cookies are. */
export type ConfirmIo = LoginIo

type ConfirmCommand = { stateDir: string; label: string; publication: string | null; options: ToolOptions }

/** Where Substack was asked to start, and how it will give the person the code; `method` is null when it asks for none. */
type Started = { host: string; method: ConfirmationMethod | null }

/** Reads the command line; its arguments are never echoed, since one may have been the code. */
function parseConfirmCommand(argv: string[], io: ConfirmIo): ConfirmCommand {
  const { values, rest } = parseFlagArgs(argv, { values: [ACCOUNT_FLAG, PUBLICATION_FLAG, STATE_DIR_FLAG] })
  if (rest.length > 0) throw usageError(USAGE)
  const { stateDir, options } = resolveCommandPacing(values[STATE_DIR_FLAG], io)
  return {
    stateDir,
    options,
    label: commandLabel(values[ACCOUNT_FLAG] ?? DEFAULT_LABEL),
    publication: namedPublication(values[PUBLICATION_FLAG]),
  }
}

/** Runs `run` as one call of the account that writes: it changes the session, and the start sends an email. */
async function writeCall<T>(
  command: ConfirmCommand,
  io: ConfirmIo,
  run: (client: SubstackClient) => Promise<T>,
): Promise<T> {
  const { stateDir, label, options } = command
  const { profile, env, now, signal, sleep, lockWaitMs, connect, lookup } = io
  // A call to Substack reads no working tree; the state directory stands in for the one a tool's context needs.
  const ctx: ToolContext = {
    cwd: stateDir,
    stateDir,
    options,
    signal,
    runtime: createToolRuntime({ profile, env, now }),
  }
  const { result } = await callSubstack(ctx, { account: label, kind: "write" }, run, {
    sleep,
    lockWaitMs,
    connect,
    lookup,
  })
  return result
}

/** Asks Substack to start the confirmation on the account's publication, as one call. */
function startedOn(command: ConfirmCommand, io: ConfirmIo): Promise<Started> {
  return writeCall(command, io, async (client) => {
    const host = confirmationHost(await client.profile(), command.publication)
    return { host, method: await startConfirmation(client, host) }
  })
}

/** What the person is told once Substack has started: where the code comes from. */
function startedMessage(method: ConfirmationMethod, label: string): string {
  return method === "email"
    ? `Substack sent a code to the email address of account "${label}".`
    : `Substack wants the code your authenticator app shows for account "${label}".`
}

/** The code the person gave, without any white space; empty when none was. */
async function readCode(io: ConfirmIo): Promise<string> {
  return (await io.readStdin()).replace(/\s/gu, "")
}

/** `more` tries as a person reads them: `2 more tries.`, `1 more try.` */
function triesLeft(more: number): string {
  return `${more} more ${more === 1 ? "try" : "tries"}.`
}

/**
 * The `confirm` command: asks Substack to confirm that the person is there
 * before it releases what it refused for want of that (`details.reason`
 * `reauthentication`). It starts the confirmation on the account's own
 * publication (`--publication` when it has several), which has Substack email
 * a code or ask for the one an authenticator app shows, then reads the code
 * from standard input (on a terminal as a hidden prompt, piped to its end),
 * removes any white space in it and sends it. The two requests are two calls
 * of the account, each counted as a write and paced like any call, with the
 * typing between them outside any call and its lock. A session that needs no
 * confirmation is told so and nothing is read. On a terminal a code Substack
 * does not take may be typed again, up to three tries in all, and the start is
 * never sent twice; a pipe holds one. The code is never an argument, and never
 * in a message. Takes `--account <label>` (default `default`),
 * `--publication <name>` and `--state-dir <path>`, and reads the pacing
 * settings from their variables. Resolves to the exit code: 0 once Substack
 * confirmed or asked for no confirmation, 1 after a failure, 2 for a mistake in
 * the command line.
 */
export async function runConfirmCommand(argv: string[], io: ConfirmIo): Promise<number> {
  let command: ConfirmCommand
  try {
    command = parseConfirmCommand(argv, io)
  } catch (error) {
    return handleCommandError(error, io, { mode: "usage" })
  }
  const { label } = command
  const tries = io.isTTY === true ? MAX_TRIES : 1

  try {
    throwIfCancelled(io.signal)
    const { host, method } = await startedOn(command, io)
    if (method === null) {
      io.stdout(`Substack asks for no confirmation of account "${label}" now.\n`)
      return EXIT_OK
    }
    io.stderr(`${startedMessage(method, label)}\n`)

    for (let tried = 1; ; tried++) {
      throwIfCancelled(io.signal)
      const code = await readCode(io)
      if (code === "") {
        printCommandError(io, NO_CODE)
        return EXIT_FAILED
      }
      const left = tries - tried
      if (!isConfirmationCode(code)) {
        printCommandError(io, left > 0 ? `${NOT_A_CODE}; ${triesLeft(left)}` : `${NOT_A_CODE}.`)
        if (left > 0) continue
        return EXIT_FAILED
      }
      try {
        await writeCall(command, io, (client) => completeConfirmation(client, host, code))
      } catch (error) {
        if (!isRefusedCode(error)) throw error
        if (left === 0) {
          printCommandError(io, TRIES_USED_UP)
          return EXIT_FAILED
        }
        printCommandError(io, `${NOT_TAKEN}; ${triesLeft(left)}`)
        continue
      }
      io.stdout(`Substack confirmed account "${label}". What it refused for want of this can be tried again.\n`)
      return EXIT_OK
    }
  } catch (error) {
    return handleCommandError(error, io, { abortMessage: "Cancelled." })
  }
}
