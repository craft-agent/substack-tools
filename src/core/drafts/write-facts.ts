import { imagesDigest, type ImageSummary } from "../images/summarize"
import type { OwnPublication } from "../substack/own-publication"
import type { CallDescription, CallFact } from "../tool"
import type { DocNode } from "../document/node"
import { planCreate } from "./create-plan"
import type { CreateResolution } from "./create-resolve"
import { keptTypes } from "./view"
import type { DraftCreateInput } from "./write-schemas"

/** The label of the `Body` fact and of the text of a draft's description. */
export const BODY_LABEL = "Body"

/** The words of the `Effect` fact of a write that only makes a draft. */
const PRIVATE_DRAFT_EFFECT = "Private draft; nothing is published or emailed"

/** The `Publication` fact: its name and host, or its host alone when it has no name. */
export function publicationFact({ name, host }: Pick<OwnPublication, "name" | "host">): CallFact {
  return { label: "Publication", value: name === null ? host : `${name} (${host})` }
}

/** The `Effect` fact of a write that makes a private draft. */
export function privateDraftEffectFact(): CallFact {
  return { label: "Effect", value: { text: PRIVATE_DRAFT_EFFECT } }
}

/** The `Body` fact: how many characters (code points) the Markdown has, as `1 character` or `42 characters`. */
export function bodyFact(markdown: string): CallFact {
  const characters = Array.from(markdown).length
  return {
    label: BODY_LABEL,
    value: { text: characters === 1 ? "{characters} character" : "{characters} characters", values: { characters } },
  }
}

/**
 * The fact `label` of `nodes`: how many there are and their types as `view` names them, as `1 node: button`; none
 * when there are none.
 */
export function nodesFacts(label: string, nodes: readonly DocNode[]): CallFact[] {
  if (nodes.length === 0) return []
  const count = nodes.length
  return [
    {
      label,
      value: {
        text: count === 1 ? "{count} node: {types}" : "{count} nodes: {types}",
        values: { count, types: keptTypes(nodes).types.join(", ") },
      },
    },
  ]
}

/** The `Carried whole` fact: how many nodes the Markdown carries in markers and their types; none when it carries none. */
export function carriedWholeFacts(kept: readonly DocNode[]): CallFact[] {
  return nodesFacts("Carried whole", kept)
}

/** The `Image` fact of one local image: its file's name and size, as `a.png (42 bytes)`. */
export function imageFact({ name, bytes }: Pick<ImageSummary, "name" | "bytes">): CallFact {
  return {
    label: "Image",
    value: {
      text: bytes === 1 ? "{name} ({bytes} byte)" : "{name} ({bytes} bytes)",
      values: { name, bytes },
    },
  }
}

/**
 * What the prompt of a call to create a draft shows, facts in the order of what decides the answer, the body as the
 * text, and the account, the publication and the images as pins. The same state gives the same description.
 */
export function describeCreate(args: DraftCreateInput, resolved: CreateResolution): CallDescription {
  const plan = planCreate(args)
  const { own, userId, images } = resolved
  return {
    facts: [
      publicationFact(own),
      privateDraftEffectFact(),
      { label: "Title", value: plan.title },
      ...(plan.subtitle === "" ? [] : [{ label: "Subtitle", value: plan.subtitle }]),
      { label: "Audience", value: plan.audience },
      bodyFact(args.markdown),
      ...carriedWholeFacts(plan.kept),
      ...images.map(imageFact),
    ],
    text: { label: BODY_LABEL, body: args.markdown },
    pins: { account: String(userId), publication: String(own.id), images: imagesDigest(images) },
  }
}
