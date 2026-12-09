import { isRecord } from "../describe"
import { isToolError, ToolError } from "../errors"
import { requireRuntime } from "../runtime"
import type { SubstackCall } from "../substack/call"
import type { SubstackClient } from "../substack/client"
import { failure } from "../substack/client-reply"
import type { WriteEntry } from "../substack/outbox"
import {
  namedPublication,
  ownSubstackHost,
  publicationSummary,
  signedInPublication,
  type OwnPublication,
} from "../substack/own-publication"
import { uncertainWrite } from "../substack/uncertain-write"
import { confirmWrite, type ToolContext, type ToolSpec } from "../tool"
import { PUBLISHED_HINT, readRelease, type ReleaseShown, UNREAD_HINT } from "./release-look"
import { releaseTime } from "./release-time"
import { confirmMessage } from "./schedule-facts"
import { planSchedule, schedulable, type SchedulePlan } from "./schedule-plan"
import { resolveSchedule } from "./schedule-resolve"
import { DRAFT_SCHEDULE_ID, type DraftScheduleInput, type DraftScheduleOutput } from "./schedule-schemas"

/** The ledger's name for the request that sets the draft's email setting. */
const SET_EMAIL_STEP = "set_email"

/** The ledger's name for the request that makes the release, which is the write itself. */
const SCHEDULE_STEP = "schedule"

/** What the draft showed of its release when it was read after the schedule; `shown` of a result. */
type Shown = DraftScheduleOutput["shown"]

/**
 * What one look at the draft after an `uncertain` request found: one release at the time asked (`scheduled`), another
 * time or several releases (`differs`), none (`not_scheduled`), it is published (`published`), or it could not be read
 * (`failed`).
 */
type Look = "scheduled" | "differs" | "not_scheduled" | "published" | "failed"

/** What the look showed, as a hint: what was seen, never what happened. */
const LOOK_HINTS: Readonly<Record<Look, string>> = {
  scheduled: "Hint only: the draft shows one release, at the time asked.",
  differs: "Hint only: the draft shows a release at another time, or several releases.",
  not_scheduled: "Hint only: the draft shows no release.",
  published: PUBLISHED_HINT,
  failed: UNREAD_HINT,
}

/** The note of a result by what the draft showed, where it needs nothing of the call. */
const NOTES: Readonly<Record<Extract<Shown, "published" | "unread">, string>> = {
  published:
    "Substack took the schedule, but the draft is published, so the release may have gone out. Read it with `substack_draft_read` `view` and tell the person.",
  unread:
    "Substack took the schedule, but the draft could not be read afterwards. Read it with `substack_draft_read` `view` to see its release and its email setting.",
}

/** An email setting in words. */
function settingText(setting: boolean | null): string {
  if (setting === null) return "not given"
  return setting ? "on" : "off"
}

/** Whether `scheduled` holds exactly one release time, and it is the moment `plan` asks for. */
function atTheTimeAsked(scheduled: readonly string[], plan: SchedulePlan): boolean {
  const [only, ...rest] = scheduled
  return only !== undefined && rest.length === 0 && Date.parse(only) === plan.time.ms
}

/**
 * What a read of the draft after the schedule shows: `published` for a published draft, whatever it lists; else
 * `as_asked` for exactly one release at the time asked with the email setting asked, and `differs` for anything else;
 * `unread` for no read.
 */
function shownOf(read: ReleaseShown | null, plan: SchedulePlan): Shown {
  if (read === null) return "unread"
  if (read.published) return "published"
  return atTheTimeAsked(read.scheduled, plan) && read.draft.emails_on_release === plan.sendEmail
    ? "as_asked"
    : "differs"
}

/** The look a read of the draft is reported as, by the release alone: the email setting is reported beside it. */
function lookOf(read: ReleaseShown | null, plan: SchedulePlan): Look {
  if (read === null) return "failed"
  if (read.published) return "published"
  if (read.scheduled.length === 0) return "not_scheduled"
  return atTheTimeAsked(read.scheduled, plan) ? "scheduled" : "differs"
}

/** What a draft that is not published shows of its release and its email setting that is not what the call asked, in words. */
function differences(read: ReleaseShown, plan: SchedulePlan): string[] {
  const [first = "", ...rest] = read.scheduled
  const found: string[] = []
  if (read.scheduled.length === 0) found.push("it shows no release")
  else if (rest.length > 0) found.push(`it shows ${read.scheduled.length} releases, the first at ${first}`)
  else if (!atTheTimeAsked(read.scheduled, plan)) found.push(`it shows a release at ${first}, not at the time asked`)
  const { emails_on_release: setting } = read.draft
  if (setting !== plan.sendEmail) {
    found.push(`its email setting is ${settingText(setting)}, where ${settingText(plan.sendEmail)} was asked`)
  }
  return found
}

/** The note of a result: what the call did and, unless the draft shows what was asked, what to do about it. */
function noteOf(shown: Shown, read: ReleaseShown | null, plan: SchedulePlan): string {
  if (shown === "published" || shown === "unread") return NOTES[shown]
  if (shown === "as_asked") {
    const email = plan.sendEmail ? "with an email to subscribers" : "without an email"
    return `The release is scheduled for ${plan.time.iso}, as asked, ${email}. It can be cancelled with \`substack_draft_unschedule\` before then.`
  }
  const shows = read === null ? [] : differences(read, plan)
  return (
    `Substack took the schedule, but the draft does not show it as asked: ${shows.join("; ")}. ` +
    "The email setting decides who is emailed at the release. " +
    "Read the draft with `substack_draft_read` `view` and decide with the person; do not schedule it again before then."
  )
}

/**
 * One look at the draft after an `uncertain` request, and the error built from it: what the client said, what the
 * look showed and what to do. `emails_on_release` is the setting the draft showed, null when it was not read.
 */
async function uncertainAfter(
  client: SubstackClient,
  own: OwnPublication,
  plan: SchedulePlan,
  error: ToolError,
  step: string,
): Promise<ToolError> {
  const read = await readRelease(client, own, plan.id)
  const happened =
    step === SET_EMAIL_STEP
      ? "The draft's email setting may have been changed, and no release was requested."
      : "The draft may have been scheduled."
  const look = lookOf(read, plan)
  const advice =
    `${happened} ${LOOK_HINTS[look]} ` +
    "Read the draft with `substack_draft_read` `view`, and do not schedule it again before a person has looked."
  const found = { look, draft: plan.id, emails_on_release: read?.draft.emails_on_release ?? null }
  return uncertainWrite(error, step, found, advice)
}

/**
 * The error of a release refused after the email setting was changed: the same code and message, with what was
 * changed and not changed back, and the refusal kept as its cause.
 */
function refusedAfterEmailChange(error: ToolError, plan: SchedulePlan): ToolError {
  return new ToolError(
    error.code,
    `${error.message} The draft's email setting was changed to ${settingText(plan.sendEmail)} before the release was refused, and was not changed back.`,
    { cause: error, details: { ...error.details, step: SCHEDULE_STEP, email_setting_changed: true } },
  )
}

/**
 * Sets the draft's email setting, once. A reply that is not the draft is `uncertain`, since Substack answered and the
 * setting may have changed. An `uncertain` failure gets one look at the draft before it is thrown; any other failure
 * passes through as it is, with nothing changed.
 */
async function sendEmailSetting(
  client: SubstackClient,
  entry: WriteEntry,
  own: OwnPublication,
  plan: SchedulePlan,
): Promise<void> {
  try {
    await entry.step(SET_EMAIL_STEP, { decisive: true }, async () => {
      const reply = await client.send("PUT", `${own.api}/drafts/${plan.id}`, { should_send_email: plan.sendEmail })
      if (!isRecord(reply) || reply.id !== plan.id) {
        throw failure(
          "uncertain",
          "unexpected_reply",
          "Substack answered the request to change the draft's email setting with something that is not the draft.",
        )
      }
    })
  } catch (error) {
    if (!isToolError(error) || error.code !== "uncertain") throw error
    throw await uncertainAfter(client, own, plan, error, SET_EMAIL_STEP)
  }
}

/**
 * Makes the release, once; any reply the client lets through is a success, since its shape is not known. An
 * `uncertain` failure gets one look at the draft before it is thrown. Any other failure passes through as it is, except
 * after `emailChanged`, when it says the email setting was changed.
 */
async function sendRelease(
  client: SubstackClient,
  entry: WriteEntry,
  own: OwnPublication,
  plan: SchedulePlan,
  emailChanged: boolean,
): Promise<void> {
  try {
    await entry.step(SCHEDULE_STEP, { decisive: true }, () =>
      client.send("POST", `${own.api}/drafts/${plan.id}/scheduled_release`, { trigger_at: plan.time.triggerAt }),
    )
  } catch (error) {
    if (!isToolError(error)) throw error
    if (error.code === "uncertain") throw await uncertainAfter(client, own, plan, error, SCHEDULE_STEP)
    throw emailChanged ? refusedAfterEmailChange(error, plan) : error
  }
}

/**
 * Schedules the draft's release as one write call: finds the account's publication and reads the draft (every refusal
 * of that sends nothing and opens no ledger), checks the time once more at the runtime's clock, since the call may
 * have waited for the lock, then sets the draft's email setting when it differs and makes the release, each once, and
 * reads the draft once more for what it shows. The ledger of the write is removed when it ends known and kept when a
 * step is `uncertain` or never answered. Nothing is retried or rolled back, a read that fails never turns the success
 * into an error, and no message, error or ledger holds a title or a body. Local arguments are checked again here and
 * refuse before a request.
 */
export async function scheduleDraft(
  args: DraftScheduleInput,
  ctx: ToolContext,
  call: SubstackCall,
): Promise<DraftScheduleOutput> {
  const { runtime } = requireRuntime(ctx, "Writes")
  const plan = planSchedule(args, runtime.now())
  const named = namedPublication(args.publication)

  const { account, result } = await call({ account: args.account, kind: "write" }, async (client, outbox) => {
    const { own } = await signedInPublication(client, named)
    const { current } = schedulable(await client.get(`${own.api}/drafts/${plan.id}`), own, plan)
    releaseTime(args.at, runtime.now())
    const entry = await outbox.begin({ tool: DRAFT_SCHEDULE_ID, publication: ownSubstackHost(own), draft: plan.id })
    try {
      const emailChanged = (current.emails_on_release === true) !== plan.sendEmail
      if (emailChanged) await sendEmailSetting(client, entry, own, plan)
      await sendRelease(client, entry, own, plan, emailChanged)
      return { own, read: await readRelease(client, own, plan.id) }
    } finally {
      await entry.close()
    }
  })
  const shown = shownOf(result.read, plan)
  return {
    account,
    publication: publicationSummary(result.own),
    draft: result.read?.draft ?? null,
    at: plan.time.iso,
    email_requested: plan.sendEmail,
    shown,
    note: noteOf(shown, result.read, plan),
  }
}

/**
 * Schedules the release after the person's own form, when the entry point gives one: the form is answered outside the
 * write call, never under the label's lock, and a call that is refused or declined sends nothing. Without a form the
 * harness's approval stands.
 */
export async function scheduleWithConsent(
  spec: Pick<ToolSpec, "id" | "class">,
  args: DraftScheduleInput,
  ctx: ToolContext,
  call: SubstackCall,
): Promise<DraftScheduleOutput> {
  if (ctx.confirm) await confirmWrite(spec, ctx, confirmMessage(await resolveSchedule(args, ctx, call)))
  return scheduleDraft(args, ctx, call)
}
