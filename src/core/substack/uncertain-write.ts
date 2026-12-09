import { ToolError, type ErrorDetails } from "../errors"

/**
 * The `uncertain` error of a write that may have gone through: the client's message, then `advice` (what the look
 * afterwards showed and what to do), with the client's `reason` and `status` kept, the ledger's `step` and what the
 * look found in `found`.
 */
export function uncertainWrite(error: ToolError, step: string, found: ErrorDetails, advice: string): ToolError {
  const { reason, status } = error.details ?? {}
  const details: ErrorDetails = {
    ...(typeof reason === "string" && { reason }),
    ...(typeof status === "number" && { status }),
    step,
    ...found,
  }
  return new ToolError("uncertain", `${error.message} ${advice}`, { cause: error, details })
}
