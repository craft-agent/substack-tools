import { isRecord } from "../describe"
import { isToolError, type ToolError } from "../errors"
import type { Profile, SubstackClient } from "./client"
import { failure, where } from "./client-reply"
import { ownPublicationOf, ownSubstackHost } from "./own-publication"

/** How Substack asks the person for the code: an email it sends, or an authenticator app. */
export type ConfirmationMethod = "email" | "totp"

/** The host a confirmation is started on when the account has no publication of its own and none is named. */
const ROOT_HOST = "https://substack.com"

const START_PATH = "/api/v1/reauthenticate/start"

const COMPLETE_PATH = "/api/v1/reauthenticate/complete"

/** The `details.reason` of a code Substack did not take. */
const CODE_REASON = "code"

/** The `details.reason` of a reply to the start that is not understood. */
const CONFIRMATION_REASON = "confirmation"

/** The `details.reason` of an account that owns no publication. */
const NO_PUBLICATION_REASON = "no_publication"

/** The status Substack answers a wrong code with. */
const WRONG_CODE_STATUS = 400

/** What a code is made of, and how long. */
const CODE_PATTERN = /^[A-Za-z0-9-]{4,16}$/

const METHODS: ReadonlySet<unknown> = new Set<ConfirmationMethod>(["email", "totp"])

/** Whether `text` can be a confirmation code: 4 to 16 letters, digits and `-`. */
export function isConfirmationCode(text: string): boolean {
  return CODE_PATTERN.test(text)
}

/**
 * The `https://<host>` a confirmation is asked on: the `<subdomain>.substack.com`
 * host of the account's own publication, picked from its `profile` as the draft
 * tools pick theirs (`named` is a host from `namedPublication`, else the primary
 * one), so a publication that is not the account's fails as it does for them.
 * `https://substack.com` when none is named and the account owns none.
 */
export function confirmationHost(profile: Profile, named: string | null): string {
  try {
    return `https://${ownSubstackHost(ownPublicationOf(profile, named))}`
  } catch (error) {
    if (named === null && isToolError(error) && error.details?.reason === NO_PUBLICATION_REASON) return ROOT_HOST
    throw error
  }
}

/**
 * Asks Substack on `host` to start a confirmation of the person. It sends the
 * code when it wants one: the method it will be given by, or null when the
 * session needs none. A reply of any other shape is `upstream_error`
 * (`details.reason` `confirmation`); the failures of the request pass through.
 */
export async function startConfirmation(client: SubstackClient, host: string): Promise<ConfirmationMethod | null> {
  const reply = await client.send("POST", `${host}${START_PATH}`, {})
  if (isRecord(reply)) {
    const { method } = reply
    if (method === undefined || method === null || method === "") return null
    if (METHODS.has(method)) return method as ConfirmationMethod
  }
  throw failure(
    "upstream_error",
    CONFIRMATION_REASON,
    `${where(new URL(START_PATH, host))} answered the start of the confirmation with something that is not understood.`,
  )
}

/** A code Substack did not take: `invalid_argument`, `details.reason` `code`. */
function refusedCode(): ToolError {
  return failure("invalid_argument", CODE_REASON, "Substack did not take that code.")
}

/** Whether `error` says that Substack did not take a code, which a person may give again. */
export function isRefusedCode(error: unknown): boolean {
  return isToolError(error) && error.code === "invalid_argument" && error.details?.reason === CODE_REASON
}

/** Whether Substack's reply to a code says it was taken: an empty one, or an object that names no error. */
function wasTaken(reply: unknown): boolean {
  if (reply === null) return true
  if (!isRecord(reply)) return false
  const { errors } = reply
  return !("error" in reply) && reply.success !== false && !(Array.isArray(errors) && errors.length > 0)
}

/**
 * Sends `code` to Substack on `host`. Returns when Substack took it. A code it
 * did not take, whether by a reply that says so or by a 400, is
 * `invalid_argument` (`details.reason` `code`) with a message that says
 * nothing of the code; every other failure passes through.
 */
export async function completeConfirmation(client: SubstackClient, host: string, code: string): Promise<void> {
  let reply: unknown
  try {
    reply = await client.send("POST", `${host}${COMPLETE_PATH}`, { code })
  } catch (error) {
    if (isToolError(error) && error.code === "upstream_error" && error.details?.status === WRONG_CODE_STATUS) {
      throw refusedCode()
    }
    throw error
  }
  if (!wasTaken(reply)) throw refusedCode()
}
