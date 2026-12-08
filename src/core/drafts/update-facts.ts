import { imagesDigest } from "../images/summarize"
import type { CallDescription, CallFact } from "../tool"
import type { Draft } from "./schemas"
import type { UpdateResolution } from "./update-resolve"
import { BODY_LABEL, imageFact, nodesFacts, publicationFact } from "./write-facts"

/** The words of the `Effect` fact of a change to a draft that is not scheduled. */
const PRIVATE_EFFECT = "The draft stays private; nothing is published or emailed"

/** The words of the `Effect` fact of a change to a scheduled draft, and what is added to them for the email setting. */
const SCHEDULED_EFFECT = "Scheduled for {when}; its release goes out with this change"
const SCHEDULED_EMAILS = ", and emails subscribers"
const SCHEDULED_WITHOUT_EMAIL = ", without an email"

/** The `Effect` fact: the draft stays private, or when its release goes out and whether it emails. */
function effectFact({ scheduled_for, emails_on_release }: Draft): CallFact {
  if (scheduled_for === null) return { label: "Effect", value: { text: PRIVATE_EFFECT } }
  const email = emails_on_release === null ? "" : emails_on_release ? SCHEDULED_EMAILS : SCHEDULED_WITHOUT_EMAIL
  return { label: "Effect", value: { text: `${SCHEDULED_EFFECT}${email}`, values: { when: scheduled_for } } }
}

/** The `Draft` fact: the draft's title as it is now and its id. */
function draftFact({ id, title }: Draft): CallFact {
  return {
    label: "Draft",
    value:
      title === null
        ? { text: "(untitled) (id {id})", values: { id } }
        : { text: "{title} (id {id})", values: { title, id } },
  }
}

/** The `Body` fact: that the body is replaced, and how many characters (code points) the new one has. */
function replacedBodyFact(markdown: string): CallFact {
  const characters = Array.from(markdown).length
  return {
    label: BODY_LABEL,
    value: {
      text: characters === 1 ? "replaced, {characters} character" : "replaced, {characters} characters",
      values: { characters },
    },
  }
}

/**
 * What the prompt of a call to change a draft shows, facts in the order of what decides the answer: the publication,
 * what the change does and to which draft, what it changes, the nodes it lets go or adds and each image; the new body
 * as the text; and the account, the publication, the draft's revision and the images as pins. The same state gives
 * the same description.
 */
export function describeUpdate({ own, userId, plan, change, images }: UpdateResolution): CallDescription {
  const { title, subtitle, audience, markdown } = plan
  return {
    facts: [
      publicationFact(own),
      effectFact(change.current),
      draftFact(change.current),
      ...(title === undefined ? [] : [{ label: "Title", value: title }]),
      ...(subtitle === undefined
        ? []
        : [{ label: "Subtitle", value: subtitle === "" ? { text: "(none)" } : subtitle }]),
      ...(audience === undefined ? [] : [{ label: "Audience", value: audience }]),
      ...(markdown === undefined ? [] : [replacedBodyFact(markdown)]),
      ...nodesFacts("Dropped", change.dropped),
      ...nodesFacts("Added", change.added),
      ...images.map(imageFact),
    ],
    ...(markdown === undefined ? {} : { text: { label: BODY_LABEL, body: markdown } }),
    pins: {
      account: String(userId),
      publication: String(own.id),
      revision: change.revision,
      images: imagesDigest(images),
    },
  }
}
