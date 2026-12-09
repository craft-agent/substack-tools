import { z } from "zod"
import type { CookieSource } from "../substack/cookies"
import type { UnsettledWrite } from "../substack/outbox-read"

/** What a label's cookies are like, as far as its variable or file tells. */
export type CookieStatus = "available" | "missing" | "invalid" | "unreadable"

/** The next steps an account can need. */
export const ACTIONS = ["login", "repair_state", "wait"] as const

/** What an account's reads and writes allow it. */
export const HEALTHS = ["ready", "action_needed", "waiting"] as const

export const accountReadInput = z.strictObject({
  account: z.string().optional().describe("The account's label. Left out, every account is reported, sorted by label."),
})

const usageSchema = z.object({
  reads_last_hour: z.number(),
  reads_per_hour: z.number(),
  reads_last_day: z.number(),
  reads_per_day: z.number(),
  writes_last_day: z.number(),
  writes_per_day: z.number(),
})

const unsettledWriteSchema = z.object({
  tool: z.string(),
  publication: z
    .string()
    .nullable()
    .describe("The publication's Substack host; null for a write that has none, such as a Note."),
  draft: z.number().nullable(),
  step: z.string(),
  status: z.enum(["uncertain", "unanswered"] satisfies UnsettledWrite["status"][]),
  started: z.string(),
  at: z.string(),
})

export const accountSchema = z.object({
  account: z.string(),
  cookies: z.object({
    source: z.enum(["variable", "file"] satisfies CookieSource[]).nullable(),
    status: z.enum(["available", "missing", "invalid", "unreadable"] satisfies CookieStatus[]),
  }),
  refused: z.object({ at: z.string(), error: z.string().nullable() }).nullable(),
  rate_limited_until: z.string().nullable(),
  usage: usageSchema,
  unsettled_writes: z.array(unsettledWriteSchema),
  unsettled_writes_total: z.number(),
  health: z.enum(HEALTHS),
  reasons: z.array(z.string()),
  action: z.enum(ACTIONS).nullable(),
  hint: z.string().nullable(),
  recovery_command: z.string().nullable(),
})

export const accountReadOutput = z.object({ accounts: z.array(accountSchema) })

export type AccountRow = z.infer<typeof accountSchema>
