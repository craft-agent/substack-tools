import { substackAccountRead } from "./core/account/read"
import { substackDraftCreate } from "./core/drafts/create"
import { substackDraftPublish } from "./core/drafts/publish"
import { substackDraftRead } from "./core/drafts/read"
import { substackDraftSchedule } from "./core/drafts/schedule"
import { substackDraftUnschedule } from "./core/drafts/unschedule"
import { substackDraftUpdate } from "./core/drafts/update"
import { substackInboxRead } from "./core/inbox/read"
import { substackNoteCreate } from "./core/notes/create"
import { substackPostRead } from "./core/posts/read"
import { substackPublicationRead } from "./core/publication/read"
import type { ToolSpec } from "./core"

/** Every tool spec of the package; entry points register their tools from this list. */
export const ALL_TOOLS: ToolSpec[] = [
  substackAccountRead,
  substackPostRead,
  substackInboxRead,
  substackPublicationRead,
  substackDraftRead,
  substackDraftCreate,
  substackDraftUpdate,
  substackDraftPublish,
  substackDraftSchedule,
  substackDraftUnschedule,
  substackNoteCreate,
]
