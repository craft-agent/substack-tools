import { argumentRules } from "../substack/arguments"
import type { PostReadInput } from "./schemas"

/** The arguments each method of the post read takes, so one that does not belong to the method is refused. */
export const { refuseForeignArguments, requireArgument } = argumentRules<PostReadInput>({
  names: ["method", "account", "publication", "query", "limit", "cursor", "post"],
  shared: ["method", "account"],
  methods: { archive: ["publication", "query", "limit", "cursor"], view: ["post"] },
})
