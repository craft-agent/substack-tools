import type { CallDescription } from "../tool"
import type { PublishResolution } from "./publish-resolve"
import { draftFact, emailFact, EVERY_SUBSCRIBER, EVERYONE, UNTITLED, unsettledFacts, wordsFact } from "./release-facts"
import { publicationFact } from "./write-facts"

/** The words of the `Effect` fact of a publication: it is public at once, whoever is emailed. */
const PUBLIC_EFFECT = "Public at once; publishing cannot be undone"

/**
 * What the prompt of a call to publish a draft shows, facts in the order of what decides the answer: the publication,
 * that the post is public at once, who is emailed, the draft, its audience, how long its body is and the earlier
 * calls whose outcome is unknown; no text, since the body is not what the call writes. The account, the publication
 * and the draft's revision are the pins. The same state gives the same description.
 */
export function describePublish({
  own,
  userId,
  plan,
  state,
  emailSubscribers,
  unsettled,
}: PublishResolution): CallDescription {
  const { audience } = state.current
  return {
    facts: [
      publicationFact(own),
      { label: "Effect", value: { text: PUBLIC_EFFECT } },
      emailFact(plan.sendEmail, audience, emailSubscribers),
      draftFact(state.current),
      ...(audience === null ? [] : [{ label: "Audience", value: audience }]),
      wordsFact(state.words),
      ...unsettledFacts(unsettled),
    ],
    pins: { account: String(userId), publication: String(own.id), revision: state.revision },
  }
}

/** Who the post is emailed to, in a sentence's words. */
function recipients({ state, emailSubscribers }: PublishResolution): string {
  if (emailSubscribers === null) return EVERY_SUBSCRIBER
  const { audience } = state.current
  const subscribers = `${emailSubscribers} email ${emailSubscribers === 1 ? "subscriber" : "subscribers"}`
  return audience === null || audience === EVERYONE
    ? subscribers
    : `those of ${subscribers} the audience ${audience} reaches`
}

/** The one line of the tool's own form: what is about to go out, to whom, and that it cannot be undone. */
export function confirmMessage(resolution: PublishResolution): string {
  const { own, plan, state } = resolution
  const title = state.current.title ?? UNTITLED
  const emailing = plan.sendEmail ? `emailing ${recipients(resolution)}` : "without an email"
  return `Publish "${title}" (draft ${state.current.id}) on ${own.host} now, ${emailing}? This cannot be undone.`
}
