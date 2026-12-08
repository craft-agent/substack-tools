import { argumentRules } from "../substack/arguments"
import type { PublicationReadInput } from "./schemas"

/** The arguments each method of the publication read takes, so one that does not belong to the method is refused. */
export const { refuseForeignArguments } = argumentRules<PublicationReadInput>({
  names: ["method", "account", "publication", "limit", "cursor"],
  shared: ["method", "account", "publication"],
  methods: { published: ["limit", "cursor"], stats: [] },
})
