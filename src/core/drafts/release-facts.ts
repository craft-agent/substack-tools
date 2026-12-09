import type { UnsettledWrite } from "../substack/outbox-read"
import type { CallFact } from "../tool"
import type { Draft } from "./schemas"
import { BODY_LABEL } from "./write-facts"

/** The audience that reaches every email subscriber. */
const EVERYONE = "everyone"

/** What a form calls a draft that has no title. */
export const UNTITLED = "(untitled)"

/** Who a release is emailed to when it has no narrower audience and the number of subscribers could not be read. */
const EVERY_SUBSCRIBER = "every email subscriber"

/** The words of the `Email` fact of a release that emails nobody, and of one whose number of subscribers is not told. */
const NO_EMAIL = "nobody; the post is on the web only"
const EVERY_SUBSCRIBER_UNCOUNTED = `${EVERY_SUBSCRIBER}; their number could not be read`

/** The label of the fact that names the earlier calls whose outcome is unknown. */
const EARLIER_CALL_LABEL = "Earlier call"

/** The `Draft` fact: the draft's title as it is now and its id. */
export function draftFact({ id, title }: Draft): CallFact {
  return {
    label: "Draft",
    value:
      title === null
        ? { text: `${UNTITLED} (id {id})`, values: { id } }
        : { text: "{title} (id {id})", values: { title, id } },
  }
}

/**
 * The `Email` fact: nobody when the release sends none; else how many email subscribers it reaches, which is every
 * one of them (said as such when their number could not be read) unless the draft's audience is narrower.
 */
export function emailFact(sendEmail: boolean, audience: string | null, count: number | null): CallFact {
  if (!sendEmail) return { label: "Email", value: { text: NO_EMAIL } }
  if (count === null) return { label: "Email", value: { text: EVERY_SUBSCRIBER_UNCOUNTED } }
  const single = count === 1
  if (audience === null || audience === EVERYONE) {
    const text = single ? "{count} email subscriber" : "{count} email subscribers"
    return { label: "Email", value: { text, values: { count } } }
  }
  const text = single
    ? "those of {count} email subscriber the audience {audience} reaches"
    : "those of {count} email subscribers the audience {audience} reaches"
  return { label: "Email", value: { text, values: { count, audience } } }
}

/**
 * Who a release is emailed to, in a sentence's words: every email subscriber when their number could not be read, else
 * their number, narrowed by the audience unless it is everyone's.
 */
export function recipients(audience: string | null, count: number | null): string {
  if (count === null) return EVERY_SUBSCRIBER
  const subscribers = `${count} email ${count === 1 ? "subscriber" : "subscribers"}`
  return audience === null || audience === EVERYONE
    ? subscribers
    : `those of ${subscribers} the audience ${audience} reaches`
}

/** The label of the fact that names when a draft is released. */
const SCHEDULED_LABEL = "Scheduled for"

/**
 * The `Scheduled for` fact of the release times of a draft that is scheduled, sorted: the time when there is one, else
 * how many releases there are and the first time.
 */
export function scheduledFact(times: readonly string[]): CallFact {
  const [when = ""] = times
  if (times.length === 1) return { label: SCHEDULED_LABEL, value: { text: "{when}", values: { when } } }
  return {
    label: SCHEDULED_LABEL,
    value: { text: "{count} releases, the first at {when}", values: { count: times.length, when } },
  }
}

/** The `Audience` fact of a draft: none when it has no audience. */
export function audienceFacts(audience: string | null): CallFact[] {
  return audience === null ? [] : [{ label: "Audience", value: audience }]
}

/** The `Body` fact of a release: how many words the body's text holds, as `1 word` or `42 words`. */
export function wordsFact(words: number): CallFact {
  return {
    label: BODY_LABEL,
    value: { text: words === 1 ? "{words} word" : "{words} words", values: { words } },
  }
}

/** The `Earlier call` fact: none for no unsettled write, else how many have an unknown outcome and when the latest was sent. */
export function unsettledFacts(writes: readonly UnsettledWrite[]): CallFact[] {
  const [first, ...rest] = writes
  if (first === undefined) return []
  if (rest.length === 0) {
    return [{ label: EARLIER_CALL_LABEL, value: { text: "outcome unknown, sent {at}", values: { at: first.at } } }]
  }
  const latest = writes.reduce((a, b) => (Date.parse(b.at) > Date.parse(a.at) ? b : a)).at
  return [
    {
      label: EARLIER_CALL_LABEL,
      value: {
        text: "{count} with an unknown outcome, the latest sent {at}",
        values: { count: writes.length, at: latest },
      },
    },
  ]
}
