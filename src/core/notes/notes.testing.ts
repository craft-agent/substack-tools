import { dirname } from "node:path"
import { substackAccountRead } from "../account/read"
import type { AccountRow } from "../account/schemas"
import type { FakeCall, FakeWrite } from "../substack/call.testing"
import { idOf, ledgerOf, ledgerStep, leftover, tempOutbox, type TempOutbox } from "../substack/outbox.testing"
import { ownCall, ownProfile, profileWith } from "../substack/own-publication.testing"
import { ago, iso, MINUTE_MS, NOW } from "../substack/pacing.testing"
import { invoke, type ToolContext } from "../tool"
import { NOTE_CREATE_ID, noteCreateInput, type NoteCreateInput } from "./schemas"

/**
 * Fixtures the Note tests share: a made-up call over a real outbox, the profile of an account with and without a
 * handle or a publication, and the reply to the post.
 */

/** A text no error, message or ledger may hold, whatever it says. */
export const NOTE_TEXT = "Quokka note 7305, said plainly."

/** The id Substack's reply gives the Note the tests post. */
export const NOTE_ID = 4321

/** The handle of the account `ownProfile` is, and the address of the Note the tests post under it. */
export const HANDLE = "annexample"
export const NOTE_URL = `https://substack.com/@${HANDLE}/note/c-${NOTE_ID}`

/** The request that posts a Note, as it is written: the trailing slash is part of it. */
export const FEED_URL = "https://substack.com/api/v1/comment/feed/"

/** What the request that posts carries besides the document. */
export const FEED_PARTS = { tabId: "for-you", surface: "feed", replyMinimumRole: "everyone" }

/** The tool's arguments as a harness would send them, checked by the input schema. */
export function noteArgs(parts: Record<string, unknown> = {}): NoteCreateInput {
  return noteCreateInput.parse({ text: NOTE_TEXT, ...parts })
}

/** The reply to the request that posts: the Note's id; `parts` replace or add keys. */
export function postedNote(parts: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: NOTE_ID, ...parts }
}

/** The profile of an account that owns a publication and has a handle; `parts` replace or add keys. */
export function handledProfile(parts: Record<string, unknown> = {}): Record<string, unknown> {
  return ownProfile(parts)
}

/** The profile of an account that owns no publication at all, with a handle: it can still post a Note. */
export function bareProfile(parts: Record<string, unknown> = {}): Record<string, unknown> {
  return profileWith([], { primaryPublication: null, ...parts })
}

/** What the fake answers besides the defaults. */
export type NoteAnswers = {
  /** The reply to the request that posts; `postedNote()` by default. */
  post?: (request: FakeWrite) => unknown
  /** The profile; an account with a handle and a publication, whose user id is 7, by default. */
  profile?: unknown
}

/** A temporary place to post a Note from: a context, a real outbox and a call that never leaves the process. */
export type NoteFixture = {
  outbox: TempOutbox
  ctx: ToolContext
  call: FakeCall
  /** The requests that post a Note, in order. */
  posts(): FakeWrite[]
}

const fixtures: NoteFixture[] = []

/** Removes what the fixtures made; call it after each test. */
export async function cleanUpNotes(): Promise<void> {
  await Promise.all(fixtures.splice(0).map((fixture) => fixture.outbox.remove()))
}

/** A fixture whose fake call answers the profile and records the Notes posted. */
export async function noteFixture(answers: NoteAnswers = {}): Promise<NoteFixture> {
  const outbox = await tempOutbox()
  const call = ownCall(
    (url) => {
      throw new Error(`The fake was not told to answer ${String(url)}.`)
    },
    answers.profile ?? handledProfile(),
    "default",
    { outbox: outbox.outbox, write: (request) => (answers.post ? answers.post(request) : postedNote()) },
  )
  const fixture: NoteFixture = {
    outbox,
    ctx: {
      cwd: outbox.paths.dir,
      stateDir: dirname(dirname(outbox.paths.dir)),
      runtime: { envPrefix: "TEST", cli: "test-cli", env: {}, now: () => NOW },
    },
    call,
    posts: () => call.writes.filter(({ method, url }) => method === "POST" && url.href === FEED_URL),
  }
  fixtures.push(fixture)
  return fixture
}

/** The account read's row for the fixture's label, as it names the writes whose outcome is unknown. */
export async function accountRow({ ctx }: Pick<NoteFixture, "ctx">): Promise<AccountRow | undefined> {
  const { accounts } = (await invoke(substackAccountRead, {}, ctx)) as { accounts: AccountRow[] }
  return accounts[0]
}

/**
 * Leaves the ledger of an earlier Note whose outcome is unknown, as a call that died would have: the `n`th, whose step
 * was sent `n` minutes before the fixture's moment. `tool` replaces the tool it names.
 */
export async function leaveNote({ outbox }: Pick<NoteFixture, "outbox">, n = 1, tool = NOTE_CREATE_ID): Promise<void> {
  const at = iso(ago(n * MINUTE_MS))
  await leftover(
    outbox.paths,
    idOf(n),
    ledgerOf([ledgerStep({ step: "post_note", at })], { tool, publication: null, started: at }),
  )
}
