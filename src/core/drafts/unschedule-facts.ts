import { unsettledFacts } from "../substack/unsettled"
import type { CallDescription } from "../tool"
import { draftFact, scheduledFact } from "./release-facts"
import type { UnscheduleResolution } from "./unschedule-resolve"
import { publicationFact } from "./write-facts"

/** The words of the `Effect` fact of a cancellation: the draft is kept, and nothing goes out. */
const CANCEL_EFFECT = "The release is cancelled; the draft stays private, and nothing is published or emailed"

/**
 * What the prompt of a call to cancel a release shows, facts in the order of what decides the answer: the
 * publication, what the call does, when the draft was to be released, the draft and the earlier calls whose outcome is
 * unknown; no text, since the call writes none. The account, the publication and the draft's revision are the pins.
 * The same state gives the same description.
 */
export function describeUnschedule({ own, userId, state, unsettled }: UnscheduleResolution): CallDescription {
  return {
    facts: [
      publicationFact(own),
      { label: "Effect", value: { text: CANCEL_EFFECT } },
      scheduledFact(state.scheduled),
      draftFact(state.current),
      ...unsettledFacts(unsettled),
    ],
    pins: { account: String(userId), publication: String(own.id), revision: state.revision },
  }
}
