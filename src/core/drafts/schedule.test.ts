import { afterEach, describe, expect, test } from "bun:test"
import { PROJECT } from "../../project"
import { ToolError } from "../errors"
import { isPersonOnly } from "../grant/guard"
import { writeTargets } from "../targets"
import { annotations, invoke, REQUIRES_USER_INTERACTION, selectTools, toolMeta } from "../tool"
import { cleanUpCreate } from "./create.testing"
import { releaseFixture, scheduleArgs } from "./release.testing"
import { substackDraftSchedule } from "./schedule"
import { gateSchedule } from "./schedule-plan"
import { draftScheduleInput, draftScheduleOutput } from "./schedule-schemas"
import { MAX_REVISION_LENGTH } from "./update-schemas"
import { OLD_REVISION } from "./update.testing"

afterEach(cleanUpCreate)

const TOOLSETS = { names: PROJECT.toolsets, defaults: PROJECT.defaultToolsets }

describe("substack_draft_schedule", () => {
  test("is an administrative tool of the publishing toolset, on by default and left out by read_only", () => {
    expect(substackDraftSchedule.id).toBe("substack_draft_schedule")
    expect(substackDraftSchedule.title).toBe("Schedule a Substack draft")
    expect(substackDraftSchedule.toolset).toBe("publishing")
    expect(substackDraftSchedule.class).toBe("administrative")
    expect(annotations(substackDraftSchedule)).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    })
    expect(toolMeta(substackDraftSchedule)).toEqual({ [REQUIRES_USER_INTERACTION]: true })
    expect(selectTools([substackDraftSchedule], {}, TOOLSETS)).toEqual([substackDraftSchedule])
    expect(selectTools([substackDraftSchedule], { read_only: true }, TOOLSETS)).toEqual([])
  })

  test("states its intent without a value", () => {
    expect(substackDraftSchedule.intent).toBe("About to schedule a Substack draft's release")
  })

  test("its description says what it does, how `at` is written, what it refuses, what it shows, what `shown` means and what `uncertain` means", () => {
    const { description } = substackDraftSchedule
    for (const word of [
      "admin of",
      "goes public at `at`",
      "`substack_draft_unschedule`",
      "`2030-01-15T09:30:00+01:00`",
      "UTC offset",
      "at least 5 minutes and at most 365 days",
      "`revision`",
      "`substack_draft_read` `view`",
      "`stale`",
      "`send_email` is required",
      "the person's to decide, never yours",
      "cannot be recalled",
      "`at_format`",
      "`at_offset`",
      "`at_too_soon`",
      "`at_too_far`",
      "`published`",
      "`scheduled`",
      "`no_title`",
      "`no_text`",
      "whose outcome is unknown",
      "asked every time",
      "email setting",
      "Nothing is rolled back",
      "`shown`",
      "`as_asked`",
      "`differs`",
      "`unread`",
      "`uncertain`",
      "never schedule it again before a person has looked",
      "Nothing is retried",
      "daily cap",
    ]) {
      expect(description).toContain(word)
    }
  })

  test("its result holds the account, the publication, the draft, the time, whether an email was asked for, what the draft showed and a note", () => {
    expect(Object.keys(draftScheduleOutput.shape)).toEqual([
      "account",
      "publication",
      "draft",
      "at",
      "email_requested",
      "shown",
      "note",
    ])
  })

  test("takes the draft, the revision, the time and send_email, which has no default", () => {
    const { properties, required, additionalProperties } = draftScheduleInput.toJSONSchema()
    expect(required).toEqual(["draft", "revision", "at", "send_email"])
    expect(Object.keys(properties ?? {})).toEqual(["account", "publication", "draft", "revision", "at", "send_email"])
    expect(additionalProperties).toBe(false)
    expect(properties?.send_email).toMatchObject({ type: "boolean" })
    expect(properties?.send_email).not.toHaveProperty("default")
    expect(properties?.at).toMatchObject({ type: "string", maxLength: 40 })
    expect(properties?.at).not.toHaveProperty("default")
    expect(JSON.stringify(properties?.at)).toContain("+01:00")
  })

  test("gates a call by what its arguments and the clock decide", () => {
    expect(substackDraftSchedule.gate).toBe(gateSchedule)
  })

  test("writes to `*`, which no harness stores, and reads nothing to say so", async () => {
    const { ctx, call } = await releaseFixture()
    expect(await writeTargets(substackDraftSchedule, scheduleArgs(), ctx)).toEqual(["*"])
    expect(call.calls).toEqual([])
  })

  test("declares the bounds `email` and `unsettled`, and can be granted: it is not person-only", () => {
    expect(substackDraftSchedule.bounds).toEqual({
      email: { kind: "allow", description: expect.any(String) },
      unsettled: { kind: "max", description: expect.any(String) },
    })
    expect(substackDraftSchedule.measure).toBeFunction()
    expect(isPersonOnly(substackDraftSchedule)).toBe(false)
  })
})

describe("the arguments of substack_draft_schedule", () => {
  const base = { draft: "7", revision: OLD_REVISION, at: "2026-03-05T09:30:00+02:00", send_email: true }

  test.each([
    ["send_email left out", { send_email: undefined }],
    ["send_email that is text", { send_email: "true" }],
    ["send_email that is a number", { send_email: 1 }],
    ["send_email that is null", { send_email: null }],
    ["at left out", { at: undefined }],
    ["at that is a number", { at: 1772700600 }],
    ["at that is null", { at: null }],
    ["at past its limit", { at: `2026-03-05T09:30:00+02:00${" ".repeat(20)}` }],
    ["an unknown argument", { surprise: 1 }],
    ["an unknown argument that sounds right", { when: "2026-03-05T09:30:00+02:00" }],
    ["a revision past its limit", { revision: "a".repeat(MAX_REVISION_LENGTH + 1) }],
    ["a draft that is too long", { draft: "1".repeat(21) }],
    ["a draft that is a number", { draft: 7 }],
    ["no draft", { draft: undefined }],
    ["no revision", { revision: undefined }],
  ])("refuse %s through invoke as invalid_argument, before anything is asked of Substack", async (_name, parts) => {
    const { ctx, call } = await releaseFixture()
    const error = await invoke(substackDraftSchedule, { ...base, ...parts }, ctx).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ToolError)
    expect((error as ToolError).code).toBe("invalid_argument")
    expect(call.calls).toEqual([])
  })

  test.each([
    ["a revision of the wrong form", { revision: "xyz" }, undefined],
    ["a draft that is no id", { draft: "abc" }, undefined],
    ["a draft of 0", { draft: "0" }, undefined],
    ["a time with no offset", { at: "2026-03-05T09:30:00" }, "at_offset"],
    ["a time that is not a time", { at: "next week" }, "at_format"],
    ["a time that is too soon", { at: "2026-03-01T12:04:00Z" }, "at_too_soon"],
    ["a time that is too far", { at: "2027-03-02T12:00:00Z" }, "at_too_far"],
  ])(
    "refuse %s as invalid_argument through invoke, from the gate and without a request",
    async (_name, parts, reason) => {
      const { ctx, call } = await releaseFixture()
      const error = await invoke(substackDraftSchedule, { ...base, ...parts }, ctx).catch((caught: unknown) => caught)
      expect(error).toMatchObject({ code: "invalid_argument" })
      if (reason !== undefined) expect((error as ToolError).details).toEqual({ reason })
      expect(call.calls).toEqual([])
    },
  )

  test.each([[true], [false]])("accept send_email %p, with an account and a publication", (sendEmail) => {
    expect(
      draftScheduleInput.safeParse({
        ...base,
        send_email: sendEmail,
        account: "default",
        publication: "ann.substack.com",
      }).success,
    ).toBe(true)
  })

  test.each(["2026-03-05T09:30:00Z", "2026-03-05T09:30+02:00", "  2026-03-05T09:30:00.123-05:00  "])(
    "accept `at` of %p, which is only checked by the gate",
    (at) => {
      expect(draftScheduleInput.safeParse({ ...base, at }).success).toBe(true)
    },
  )
})
