import { z } from "zod"
import { MAX_CURSOR_LENGTH } from "./cursor"

/** The `account` argument every read takes. */
export function accountArgument() {
  return z.string().optional().describe("The account's label; may be left out while only one account is set up.")
}

/** The `account` of a result. */
export const accountResult = z.string().describe("The label of the account that read.")

/** The `limit` argument of a paged read, described after `prefix`. */
export function limitArgument(defaultLimit: number, maxLimit: number, prefix = "") {
  return z
    .number()
    .int()
    .min(1)
    .max(maxLimit)
    .optional()
    .describe(
      `${prefix}Most items in the page, ${defaultLimit} by default and ${maxLimit} at most; a page may hold fewer with more to come.`,
    )
}

/** The `cursor` argument of a paged read, described after `prefix`. */
export function cursorArgument(prefix = "") {
  return z
    .string()
    .max(MAX_CURSOR_LENGTH)
    .optional()
    .describe(`${prefix}The \`cursor\` of the page before, to continue it; only with the same arguments that gave it.`)
}

/** The `cursor` of a paged result. */
export const cursorResult = z.string().nullable().describe("The `cursor` of the next page, null when there is no more.")
