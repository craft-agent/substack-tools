import type { Profile } from "../substack/client"

/** The most characters of a handle a Note's address is made from. */
const MAX_HANDLE_LENGTH = 60

/** A handle that is plain: letters, digits, `_` and `-`. */
const PLAIN_HANDLE = new RegExp(`^[A-Za-z0-9_-]{1,${MAX_HANDLE_LENGTH}}$`)

/** The signed-in user's handle when the profile gives a plain one; else null. */
export function handleOf(profile: Profile): string | null {
  const { handle } = profile
  return typeof handle === "string" && PLAIN_HANDLE.test(handle) ? handle : null
}

/** The public address of the Note `id` of the user `handle`; null when there is no handle to make it from. */
export function noteUrl(handle: string | null, id: number): string | null {
  return handle === null ? null : `https://substack.com/@${handle}/note/c-${id}`
}
