import { substackAccountRead } from "./core/account/read"
import { substackPostRead } from "./core/posts/read"
import type { ToolSpec } from "./core"

/** Every tool spec of the package; entry points register their tools from this list. */
export const ALL_TOOLS: ToolSpec[] = [substackAccountRead, substackPostRead]
