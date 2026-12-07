import { ToolError, isToolError, type ToolOptions } from "../core"
import type { CallOverrides } from "../core/substack/call"
import type { Profile } from "../core/substack/client"
import { cookiesFrom, hasSessionCookie, type Cookies } from "../core/substack/cookies"
import { DEFAULT_LABEL, ensureLabelDir, type LabelPaths } from "../core/substack/labels"
import { maskText } from "../core/substack/mask"
import { pacedCall } from "../core/substack/paced-call"
import { paceSettings } from "../core/substack/pacing"
import { writePrivateFile } from "../core/substack/private-file"
import {
  ACCOUNT_FLAG,
  STATE_DIR_FLAG,
  commandCookieVariable,
  commandLabel,
  handleCommandError,
  parseFlagArgs,
  resolveCommandPacing,
  usageError,
} from "./command-args"
import { EXIT_OK, throwIfCancelled, type CommandIo } from "./command-io"

const USAGE = `Login accepts only ${ACCOUNT_FLAG} and ${STATE_DIR_FLAG}; the cookies are read from standard input, never from an argument.`

/** What a refused session is told as: the check refused it, so nothing was stored. */
const COOKIES_REFUSED =
  "Substack did not accept these cookies, so nothing was stored. Sign in to substack.com in the browser again and copy the cookies afresh."

/** The most characters of a name, a handle or an id that Substack sent which a message shows. */
const MAX_SHOWN_CHARS = 80

/** The control characters stripped from what Substack sent before it is printed. */
const CONTROL_CHARACTERS = /\p{Cc}/gu

/** What `login` needs: the command's surroundings, a way to read the cookies from standard input and, for tests, what replaces the clock, the waiting and the connections. */
export type LoginIo = CommandIo &
  CallOverrides & {
    readStdin(): Promise<string>
    /** The clock, epoch ms; defaults to `Date.now`. */
    now?: () => number
  }

type LoginCommand = { stateDir: string; label: string; options: ToolOptions }

/** Reads the command line; its arguments are never echoed, since one may have been a cookie string. */
function parseLoginCommand(argv: string[], io: CommandIo): LoginCommand {
  const { values, rest } = parseFlagArgs(argv, { values: [ACCOUNT_FLAG, STATE_DIR_FLAG] })
  if (rest.length > 0) throw usageError(USAGE)
  const { stateDir, options } = resolveCommandPacing(values[STATE_DIR_FLAG], io)
  return { stateDir, options, label: commandLabel(values[ACCOUNT_FLAG] ?? DEFAULT_LABEL) }
}

/** Where the cookies come from: the label's variable when it is set and not blank, else standard input. */
async function cookieText(variable: string, io: LoginIo): Promise<{ text: string; fromVariable: boolean }> {
  const given = io.env[variable]
  if (given !== undefined && given.trim() !== "") return { text: given, fromVariable: true }
  return { text: await io.readStdin(), fromVariable: false }
}

/** The cookies in `text`, or `invalid_argument` with a fixed message, since `text` may be anything a person pasted. */
function localCookies(text: string, from: string): Cookies {
  if (!hasSessionCookie(text)) {
    throw new ToolError(
      "invalid_argument",
      `${from} must contain substack.sid=…, as a browser holds it for substack.com.`,
    )
  }
  return cookiesFrom(text, "file")
}

/** `value` as a message shows text Substack sent: without control characters, trimmed and clipped. */
function shown(value: string): string {
  return Array.from(value.replace(CONTROL_CHARACTERS, "").trim()).slice(0, MAX_SHOWN_CHARS).join("")
}

/** Who the profile is, from its own fields: `Name (@handle)`, either alone, else `user <id>`. */
function whoIs(profile: Profile): string {
  const name = typeof profile.name === "string" ? shown(profile.name) : ""
  const handle = typeof profile.handle === "string" ? shown(profile.handle) : ""
  if (name !== "" && handle !== "") return `${name} (@${handle})`
  if (name !== "" || handle !== "") return name !== "" ? name : `@${handle}`
  return `user ${shown(String(profile.id))}`
}

/** What a failed check is told as; an abort and anything unexpected pass on as they are. */
function checkFailure(error: unknown): unknown {
  if (!isToolError(error)) return error
  if (error.code === "unauthenticated") return new ToolError(error.code, COOKIES_REFUSED)
  if (error.code === "rate_limited") return new ToolError(error.code, `${error.message} Nothing was stored.`)
  return new ToolError(error.code, `The cookies could not be checked: ${error.message} Nothing was stored; try again.`)
}

/** Asks Substack once who the cookies sign in, as a paced read of the label. */
async function checkedProfile(
  paths: LabelPaths,
  cookies: Cookies,
  options: ToolOptions,
  io: LoginIo,
): Promise<Profile> {
  const { now = Date.now, signal, sleep, lockWaitMs, connect, lookup } = io
  try {
    return await pacedCall({
      paths,
      cookies,
      kind: "read",
      settings: paceSettings(options),
      run: (client) => client.profile(),
      now,
      signal,
      sleep,
      lockWaitMs,
      connect,
      lookup,
    })
  } catch (error) {
    throw checkFailure(error)
  }
}

/** The error with the cookies masked out of its message, in case a path carried them. */
function maskedError(error: unknown, secrets: readonly string[]): unknown {
  if (!isToolError(error)) return error
  const message = maskText(error.message, secrets)
  return message === error.message ? error : new ToolError(error.code, message)
}

/**
 * The `login` command: gives an account its cookies once Substack accepts
 * them. When the account's `<envPrefix>_COOKIES_<LABEL>` variable is set and
 * not blank the cookies are that variable's, nothing is stored and standard
 * input is not read. Otherwise they are read from standard input (on a
 * terminal as a hidden prompt, piped to its end). Either way they must hold
 * `substack.sid`, and Substack is asked once who they sign in, as a paced read
 * of the account: it counts against the account's caps and waits for its lock
 * and its gap like any call. Only a session Substack accepts is stored, in the
 * account's cookie file with mode 600, replacing an older one; on any failure
 * nothing is stored and a cookie file stays as it was. The cookies are never
 * an argument, and never in a message. Takes `--account <label>` (default
 * `default`) and `--state-dir <path>`, and reads the pacing settings from
 * their variables. Resolves to the exit code: 0, 1 after a failure, 2 for a
 * mistake in the command line.
 */
export async function runLoginCommand(argv: string[], io: LoginIo): Promise<number> {
  let command: LoginCommand
  try {
    command = parseLoginCommand(argv, io)
  } catch (error) {
    return handleCommandError(error, io, { mode: "usage" })
  }
  const { stateDir, label, options } = command
  const variable = commandCookieVariable(io, label)

  let secrets: readonly string[] = []
  try {
    throwIfCancelled(io.signal)
    const { text, fromVariable } = await cookieText(variable, io)
    const cookies = localCookies(text, fromVariable ? `\`${variable}\`` : "The cookies")
    secrets = cookies.secrets
    throwIfCancelled(io.signal)
    const paths = await ensureLabelDir(stateDir, label)
    const who = whoIs(await checkedProfile(paths, cookies, options, io))

    if (fromVariable) {
      io.stdout(
        maskText(
          `Signed in to Substack as ${who}. Account "${label}" uses ${variable}; nothing was stored.\n`,
          secrets,
        ),
      )
      return EXIT_OK
    }
    await writePrivateFile(paths.cookies, `${text.trim()}\n`)
    io.stdout(maskText(`Signed in to Substack as ${who}. The cookies are stored for account "${label}".\n`, secrets))
    return EXIT_OK
  } catch (error) {
    return handleCommandError(maskedError(error, secrets), io, { abortMessage: "Cancelled." })
  }
}
