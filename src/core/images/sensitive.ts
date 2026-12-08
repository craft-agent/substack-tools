import { basename, dirname, sep } from "node:path"

/** Folders whose files are never uploaded: credentials, keys, configuration and repositories (lower case). */
const SENSITIVE_FOLDERS: ReadonlySet<string> = new Set([
  ".git",
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".kube",
  ".docker",
  ".config",
  ".password-store",
  "keychains",
])

/** What the names of credentials and keys start with (lower case). */
const SENSITIVE_NAME_STARTS: readonly string[] = [".env", "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519", "credentials"]

/** The whole names of files that hold credentials (lower case). */
const SENSITIVE_NAMES: ReadonlySet<string> = new Set([".netrc", ".npmrc", ".pgpass", ".git-credentials"])

/** What the names of keys, key stores and local databases end with (lower case). */
const SENSITIVE_NAME_ENDS: readonly string[] = [
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".keychain",
  ".keychain-db",
  ".kdbx",
  ".sqlite",
  ".sqlite3",
  ".db",
]

/** Whether a folder or a file name marks `realPath` as something that must never leave the machine, in any case. */
export function isSensitive(realPath: string): boolean {
  const name = basename(realPath).toLowerCase()
  return (
    dirname(realPath)
      .split(sep)
      .some((folder) => SENSITIVE_FOLDERS.has(folder.toLowerCase())) ||
    SENSITIVE_NAMES.has(name) ||
    SENSITIVE_NAME_STARTS.some((start) => name.startsWith(start)) ||
    SENSITIVE_NAME_ENDS.some((end) => name.endsWith(end))
  )
}
