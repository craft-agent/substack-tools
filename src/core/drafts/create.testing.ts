import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import type { DocNode } from "../document/node"
import { imageTree, type ImageTree } from "../images/images.tree.testing"
import type { FakeCall, FakeWrite } from "../substack/call.testing"
import type { LabelPaths } from "../substack/labels"
import { tempOutbox, type TempOutbox } from "../substack/outbox.testing"
import { ownCall, ownProfile } from "../substack/own-publication.testing"
import { NOW } from "../substack/pacing.testing"
import type { ToolContext } from "../tool"
import { draftItem, draftsReply } from "./drafts.testing"
import { draftCreateInput, type DraftCreateInput } from "./write-schemas"

/** Fixtures the draft-create tests share: a made-up call, a temporary tree of images and a real outbox. */

/** A title and a body no message, error or ledger may hold, whatever it says. */
export const TITLE = "Zephyr title 4821"
export const BODY = "Quokka body 7305."

/** A node a body carries whole, in a marker. */
export const BUTTON = { type: "button", attrs: { url: "https://example.com/subscribe", text: "Subscribe" } }

/** The id Substack's reply gives the draft the tests create. */
export const CREATED_ID = 31

/** The address the `n`th uploaded image comes back with. */
export function imageUrl(n: number): string {
  return `https://substack-post-media.s3.amazonaws.com/public/images/${n}.png`
}

/** The document a recorded draft request carries, parsed from its `draft_body`. */
export function postedDocument(write: FakeWrite): DocNode {
  return JSON.parse((write.json as { draft_body: string }).draft_body) as DocNode
}

/** The `image2` nodes of `node`, in document order. */
export function imageNodes(node: DocNode): DocNode[] {
  const own = node.type === "image2" ? [node] : []
  return [...own, ...(node.content ?? []).flatMap(imageNodes)]
}

/** The text of every file under the outbox of `paths`, whatever it is named: what a ledger or a copy holds. */
export async function outboxText(paths: LabelPaths): Promise<string> {
  const names = await readdir(paths.outbox, { recursive: true, withFileTypes: true })
  const files = names.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
  return (await Promise.all(files.map((file) => readFile(file, "latin1")))).join("\n")
}

/** The tool's arguments as a harness would send them, checked by the input schema. */
export function createArgs(parts: Record<string, unknown> = {}): DraftCreateInput {
  return draftCreateInput.parse({ title: TITLE, markdown: BODY, ...parts })
}

/**
 * A reply to the draft's creation: the draft as Substack lists it, with the title it was given and last changed
 * when it was made. Like a row of the list, it has no time of creation.
 */
export function createdDraft(parts: Record<string, unknown> = {}): Record<string, unknown> {
  return draftItem(CREATED_ID, { draft_title: TITLE, draft_updated_at: new Date(NOW).toISOString(), ...parts })
}

/** What the fake answers besides the defaults: each kind of write, the drafts listing the look reads and the profile. */
export type CreateAnswers = {
  /** The reply to the `n`th image upload; an address by default. */
  image?: (request: FakeWrite, n: number) => unknown
  /** The reply to the draft's creation; `createdDraft()` by default. */
  draft?: (request: FakeWrite) => unknown
  /** The reply to a read of the drafts; an empty listing by default. */
  listing?: () => unknown
  /** The profile; an admin of `ann` whose user id is 7 by default. */
  profile?: unknown
}

/** A temporary place to create a draft from, with its images, its ledger and a call that never leaves the process. */
export type CreateFixture = {
  tree: ImageTree
  outbox: TempOutbox
  ctx: ToolContext
  call: FakeCall
  /** The image uploads, in order. */
  uploads(): FakeWrite[]
  /** The requests that create a draft, in order. */
  drafts(): FakeWrite[]
}

const fixtures: CreateFixture[] = []

/** Removes what the fixtures made; call it after each test. */
export async function cleanUpCreate(): Promise<void> {
  await Promise.all(fixtures.splice(0).flatMap((fixture) => [fixture.tree.remove(), fixture.outbox.remove()]))
}

/** A context whose working directory is the tree's allowed directory, at the moment `NOW`. */
export function createContext(tree: ImageTree, parts: Partial<ToolContext> = {}): ToolContext {
  return {
    cwd: tree.allowed,
    stateDir: tree.state,
    runtime: { envPrefix: "TEST", cli: "test-cli", env: { HOME: tree.home }, now: () => NOW },
    ...parts,
  }
}

/** A fixture whose fake call answers as `answers` say; the draft's creation and the image uploads are recorded. */
export async function createFixture(answers: CreateAnswers = {}): Promise<CreateFixture> {
  const tree = await imageTree()
  const outbox = await tempOutbox()
  let uploaded = 0
  const call = ownCall(
    () => (answers.listing ? answers.listing() : draftsReply([])),
    answers.profile ?? ownProfile(),
    "default",
    {
      outbox: outbox.outbox,
      write: (request) => {
        if (request.form !== undefined) {
          uploaded += 1
          return answers.image ? answers.image(request, uploaded) : { url: imageUrl(uploaded) }
        }
        return answers.draft ? answers.draft(request) : createdDraft()
      },
    },
  )
  const fixture: CreateFixture = {
    tree,
    outbox,
    ctx: createContext(tree),
    call,
    uploads: () => call.writes.filter((write) => write.form !== undefined),
    drafts: () => call.writes.filter((write) => write.form === undefined),
  }
  fixtures.push(fixture)
  return fixture
}
