import { ToolError } from "../errors"
import type { Built, Said } from "./make"

/** The `invalid_argument` of an attributes marker that is not right after the block it belongs to. */
export function misplacedMarker(): ToolError {
  return new ToolError(
    "invalid_argument",
    "A marker in the Markdown does not follow the block it belongs to. Markers must be kept exactly where they were read.",
    { details: { reason: "misplaced_marker" } },
  )
}

/** What the attributes of an image say when the Markdown's alt is empty: `null` by default, `""` where its marker says so. */
function emptyAltOf(built: Built, attrs: Said): Said {
  return built.said.alt === null && attrs.alt === "" ? { alt: "" } : {}
}

/**
 * Gives `built` the attributes `attrs` of its marker, over which what its Markdown says wins; nothing of the shape is kept.
 * One thing the Markdown cannot say is the marker's: an image whose alt is `""`, not `null`, since both are an empty alt there.
 */
export function applyAttrsMarker(built: Built, attrs: Said): void {
  built.target.attrs = { ...attrs, ...built.said, ...emptyAltOf(built, attrs) }
}
