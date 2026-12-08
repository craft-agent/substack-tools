import { argumentRules } from "../substack/arguments"
import type { DraftReadInput } from "./schemas"

/** The arguments each method of the drafts read takes, so one that does not belong to the method is refused. */
export const { refuseForeignArguments, requireArgument } = argumentRules<DraftReadInput>({
  names: ["method", "account", "publication", "limit", "cursor", "draft"],
  shared: ["method", "account", "publication"],
  methods: { list: ["limit", "cursor"], view: ["draft"], prepublish: ["draft"] },
})
