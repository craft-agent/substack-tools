import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { PROJECT } from "../../project"
import { ToolError } from "../errors"
import { grantCheck, isPersonOnly, type GrantContext } from "../grant/guard"
import type { Grant } from "../grant/model"
import { addGrant } from "../grant/store"
import { substackCall } from "../substack/call"
import { CLOCK_START, jsonReply, PROFILE_PATH } from "../substack/client.testing"
import { ownProfile } from "../substack/own-publication.testing"
import { cleanUpPaced, contextFor, pacedFixture, type PacedFixture } from "../substack/paced-call.testing"
import { iso, MINUTE_MS, tempStateDir } from "../substack/pacing.testing"
import { writeTargets } from "../targets"
import { annotations, invoke, selectTools, toolMeta, type ToolContext, type ToolSpec } from "../tool"
import { cleanUpCreate } from "./create.testing"
import { releaseFixture, SCHEDULED_AT, unscheduleArgs } from "./release.testing"
import { substackDraftUnschedule } from "./unschedule"
import { gateUnschedule } from "./unschedule-plan"
import { unscheduleTargets } from "./unschedule-resolve"
import { DRAFT_UNSCHEDULE_ID, draftUnscheduleInput, draftUnscheduleOutput } from "./unschedule-schemas"
import { MAX_REVISION_LENGTH } from "./update-schemas"
import { existingDraft, OLD_REVISION, scheduledDraft } from "./update.testing"

afterEach(async () => {
  await cleanUpCreate()
  await cleanUpPaced()
})

const TOOLSETS = { names: PROJECT.toolsets, defaults: PROJECT.defaultToolsets }

describe("substack_draft_unschedule", () => {
  test("is an overwrite tool of the publishing toolset, on by default and left out by read_only", () => {
    expect(substackDraftUnschedule.id).toBe("substack_draft_unschedule")
    expect(substackDraftUnschedule.title).toBe("Cancel a Substack draft's release")
    expect(substackDraftUnschedule.toolset).toBe("publishing")
    expect(substackDraftUnschedule.class).toBe("overwrite")
    expect(annotations(substackDraftUnschedule)).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: true,
    })
    expect(toolMeta(substackDraftUnschedule)).toBeUndefined()
    expect(selectTools([substackDraftUnschedule], {}, TOOLSETS)).toEqual([substackDraftUnschedule])
    expect(selectTools([substackDraftUnschedule], { read_only: true }, TOOLSETS)).toEqual([])
  })

  test("states its intent without a value", () => {
    expect(substackDraftUnschedule.intent).toBe("About to cancel a scheduled release on Substack")
  })

  test("its description says what it cancels, what it refuses, what it shows, what `shown` means and what `uncertain` means", () => {
    const { description } = substackDraftUnschedule
    for (const word of [
      "admin of",
      "stays a private draft",
      "nothing is published or emailed",
      "`revision`",
      "`substack_draft_read` `view`",
      "`stale`",
      "`published`",
      "`not_scheduled`",
      "`shown`",
      "`cancelled`",
      "`still_scheduled`",
      "`unread`",
      "`uncertain`",
      "never cancel again before a person has looked",
      "Nothing is retried",
      "daily cap",
    ]) {
      expect(description).toContain(word)
    }
  })

  test("its result holds the account, the publication, the draft, the times, what the draft showed and a note", () => {
    expect(Object.keys(draftUnscheduleOutput.shape)).toEqual([
      "account",
      "publication",
      "draft",
      "cancelled",
      "shown",
      "note",
    ])
  })

  test("takes the draft and the revision, with an account and a publication, and nothing else", () => {
    const { properties, required, additionalProperties } = draftUnscheduleInput.toJSONSchema()
    expect(required).toEqual(["draft", "revision"])
    expect(Object.keys(properties ?? {})).toEqual(["account", "publication", "draft", "revision"])
    expect(additionalProperties).toBe(false)
  })

  test("gates a call by what its arguments alone decide", () => {
    expect(substackDraftUnschedule.gate).toBe(gateUnschedule)
  })

  test("declares no bounds and no measure, and can be granted: it is not person-only", () => {
    expect(substackDraftUnschedule.bounds).toBeUndefined()
    expect(substackDraftUnschedule.measure).toBeUndefined()
    expect(isPersonOnly(substackDraftUnschedule)).toBe(false)
  })
})

describe("the arguments of substack_draft_unschedule", () => {
  const base = { draft: "7", revision: OLD_REVISION }

  test.each([
    ["an unknown argument", { surprise: 1 }],
    ["an argument of publish", { send_email: true }],
    ["a revision past its limit", { revision: "a".repeat(MAX_REVISION_LENGTH + 1) }],
    ["a draft that is too long", { draft: "1".repeat(21) }],
    ["a draft that is a number", { draft: 7 }],
    ["no draft", { draft: undefined }],
    ["no revision", { revision: undefined }],
  ])("refuse %s through invoke as invalid_argument, before anything is asked of Substack", async (_name, parts) => {
    const { ctx, call } = await releaseFixture()
    const error = await invoke(substackDraftUnschedule, { ...base, ...parts }, ctx).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ToolError)
    expect((error as ToolError).code).toBe("invalid_argument")
    expect(call.calls).toEqual([])
  })

  test.each([
    ["a revision of the wrong form", { revision: "xyz" }],
    ["a draft that is no id", { draft: "abc" }],
    ["a draft of 0", { draft: "0" }],
  ])("refuse %s as invalid_argument through invoke, from the gate and without a request", async (_name, parts) => {
    const { ctx } = await releaseFixture()
    await expect(invoke(substackDraftUnschedule, { ...base, ...parts }, ctx)).rejects.toMatchObject({
      code: "invalid_argument",
    })
  })

  test("accept an account and a publication", () => {
    expect(
      draftUnscheduleInput.safeParse({ ...base, account: "default", publication: "ann.substack.com" }).success,
    ).toBe(true)
  })
})

const KEY = Buffer.alloc(32, 7)
const NOT_COVERED = { code: "forbidden" }
const TARGET = "default/ann.substack.com"

let fixture: PacedFixture
let grants: GrantContext
let ctx: ToolContext
let spec: ToolSpec

beforeEach(async () => {
  fixture = await pacedFixture()
  fixture.respond((request) => jsonReply(request.url === PROFILE_PATH ? ownProfile() : scheduledDraft(SCHEDULED_AT)))
  grants = { unattended: true, dir: join(await tempStateDir(), "grants"), key: KEY, now: () => new Date(CLOCK_START) }
  ctx = contextFor(fixture, { grants })
  const call = substackCall(ctx, fixture.overrides)
  spec = {
    ...substackDraftUnschedule,
    targets: (args, context) => unscheduleTargets(draftUnscheduleInput.parse(args), context, call),
  }
})

/** A grant of the cancellation tool for `targets`. */
function grant(targets: string[]): Grant {
  return {
    id: "g1",
    tool: DRAFT_UNSCHEDULE_ID,
    targets,
    bounds: {},
    rate: null,
    created_at: iso(CLOCK_START - 24 * 60 * MINUTE_MS),
    expires_at: iso(CLOCK_START + 24 * 60 * MINUTE_MS),
    reason: "the weekly letter",
  }
}

/** Checks the call `parts` make against the grants, as `invoke` does before it runs a tool. */
function checked(parts: Record<string, unknown> = {}) {
  return grantCheck(spec, unscheduleArgs(parts), ctx, "check")
}

describe("substack_draft_unschedule while no one can be asked", () => {
  test("a call no grant covers is refused as forbidden, with no grant named, and nothing is sent", async () => {
    await expect(invoke(spec, unscheduleArgs(), ctx)).rejects.toMatchObject({
      ...NOT_COVERED,
      details: { reason: "no_grant", tool: DRAFT_UNSCHEDULE_ID },
    })
    expect(fixture.server.requests.some(({ method }) => method === "DELETE")).toBe(false)
    expect((await fixture.state()).writes).toEqual([])
  })

  test("its target is the publication, so a grant naming it covers the call", async () => {
    expect(await writeTargets(spec, unscheduleArgs(), ctx)).toEqual([TARGET])
    await addGrant(grants, grant([TARGET]))
    await expect(checked()).resolves.toMatchObject({ seq: 0 })
  })

  test("a grant for any target covers it too", async () => {
    await addGrant(grants, grant(["*"]))
    await expect(checked()).resolves.toMatchObject({ seq: 0 })
  })

  test("a grant naming another publication does not cover it", async () => {
    await addGrant(grants, grant(["default/bob.substack.com"]))
    await expect(checked()).rejects.toMatchObject({ ...NOT_COVERED, details: { reason: "target" } })
  })

  test("a call that cannot be told, such as one on a draft with no release, has `*` as its target, which a named grant does not cover", async () => {
    fixture.respond((request) => jsonReply(request.url === PROFILE_PATH ? ownProfile() : existingDraft()))
    await addGrant(grants, grant([TARGET]))
    expect(await writeTargets(spec, unscheduleArgs({ revision: OLD_REVISION }), ctx)).toEqual(["*"])
    await expect(checked({ revision: OLD_REVISION })).rejects.toMatchObject({
      ...NOT_COVERED,
      details: { reason: "target" },
    })
  })
})
