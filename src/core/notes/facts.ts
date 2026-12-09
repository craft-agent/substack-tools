import { clipLine } from "../substack/clip"
import { unsettledFacts } from "../substack/unsettled"
import type { CallDescription, CallFact } from "../tool"
import { linkedAddresses } from "./document"
import type { NoteResolution } from "./resolve"

/** The words of the `Effect` fact of a Note: it is public at once, and no tool here reaches it afterwards. */
const PUBLIC_EFFECT = "Public at once; these tools cannot read it back or delete it"

/** The label of the text of a Note's description. */
const NOTE_LABEL = "Note"

/** The most characters of the Note the tool's own form quotes. */
const MAX_BEGINNING_LENGTH = 120

/** The `Account` fact: the handle the Note is posted under, or the user's id when the profile gives no plain handle. */
function accountFact({ handle, userId }: Pick<NoteResolution, "handle" | "userId">): CallFact {
  return {
    label: "Account",
    value: handle === null ? { text: "user {id}", values: { id: userId } } : { text: "@{handle}", values: { handle } },
  }
}

/** The `Length` fact: how many characters the Note has, as `1 character` or `42 characters`. */
function lengthFact(characters: number): CallFact {
  return {
    label: "Length",
    value: { text: characters === 1 ? "{characters} character" : "{characters} characters", values: { characters } },
  }
}

/** The `Links` fact: how many bare addresses become links; none when there are none. */
function linksFacts(links: number): CallFact[] {
  if (links === 0) return []
  return [
    {
      label: "Links",
      value: { text: links === 1 ? "{count} address" : "{count} addresses", values: { count: links } },
    },
  ]
}

/**
 * What the prompt of a call to post a Note shows, facts in the order of what decides the answer: the account, that
 * the Note is public at once, its length, the addresses it links and the earlier calls whose outcome is unknown; then
 * the Note as it will be sent. The account is the pin. The same state gives the same description.
 */
export function describeNote({ userId, handle, plan, unsettled }: NoteResolution): CallDescription {
  return {
    facts: [
      accountFact({ handle, userId }),
      { label: "Effect", value: { text: PUBLIC_EFFECT } },
      lengthFact(plan.characters),
      ...linksFacts(linkedAddresses(plan.document)),
      ...unsettledFacts(unsettled),
    ],
    text: { label: NOTE_LABEL, body: plan.text },
    pins: { account: String(userId) },
  }
}

/** The one line of the tool's own form: whose Note, how long, that it is public at once, and how it begins. */
export function confirmMessage({ handle, userId, plan }: NoteResolution): string {
  const who = handle === null ? `user ${userId}` : `@${handle}`
  const beginning = clipLine(plan.text, MAX_BEGINNING_LENGTH)
  const unit = plan.characters === 1 ? "character" : "characters"
  return (
    `Post a Note of ${plan.characters} ${unit} as ${who}, public at once? These tools cannot read it back or delete it. ` +
    `It begins: "${beginning.text}${beginning.cut ? "…" : ""}"`
  )
}
