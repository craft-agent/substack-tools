import { unsettledFacts } from "../substack/unsettled"
import type { CallDescription, CallFact } from "../tool"
import { audienceFacts, draftFact, emailFact, recipients, UNTITLED, wordsFact } from "./release-facts"
import type { ReleaseTime } from "./release-time"
import type { ScheduleResolution } from "./schedule-resolve"
import { publicationFact } from "./write-facts"

/** What follows the time in the `Effect` fact and in the form: the release is not yet beyond recall. */
const CANCELLABLE = "the release can be cancelled before then"

/** The `Effect` fact: when the post goes public, in the call's own offset as well as in UTC when it names one. */
function effectFact({ given, utc }: ReleaseTime): CallFact {
  return {
    label: "Effect",
    value:
      given === null
        ? { text: `Public on {utc} UTC; ${CANCELLABLE}`, values: { utc } }
        : { text: `Public on {given} ({utc} UTC); ${CANCELLABLE}`, values: { given, utc } },
  }
}

/**
 * What the prompt of a call to schedule a draft's release shows, facts in the order of what decides the answer: the
 * publication, when the post is public, who is emailed, the draft, its audience, how long its body is and the earlier
 * calls whose outcome is unknown; no text, since the body is not what the call writes. The account, the publication
 * and the draft's revision are the pins. The same state gives the same description.
 */
export function describeSchedule({
  own,
  userId,
  plan,
  state,
  emailSubscribers,
  unsettled,
}: ScheduleResolution): CallDescription {
  const { audience } = state.current
  return {
    facts: [
      publicationFact(own),
      effectFact(plan.time),
      emailFact(plan.sendEmail, audience, emailSubscribers),
      draftFact(state.current),
      ...audienceFacts(audience),
      wordsFact(state.words),
      ...unsettledFacts(unsettled),
    ],
    pins: { account: String(userId), publication: String(own.id), revision: state.revision },
  }
}

/** The one line of the tool's own form: what is to go out, when, to whom, and that it can be cancelled before then. */
export function confirmMessage({ own, plan, state, emailSubscribers }: ScheduleResolution): string {
  const { given, utc } = plan.time
  const when = given === null ? `${utc} UTC` : `${given} (${utc} UTC)`
  const title = state.current.title ?? UNTITLED
  const emailing = plan.sendEmail
    ? `emailing ${recipients(state.current.audience, emailSubscribers)} at the release`
    : "without an email"
  return `Schedule "${title}" (draft ${state.current.id}) on ${own.host} for ${when}, ${emailing}? The release can be cancelled before then.`
}
