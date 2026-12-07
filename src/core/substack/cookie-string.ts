/**
 * `name → value` of a `;`-separated cookie string. Each piece is split at its
 * first `=`; names and values are trimmed and one pair of double quotes round
 * a value is dropped. A piece without `=`, with an empty name or an empty
 * value is skipped, and a later pair of the same name replaces the earlier.
 */
export function parseCookies(text: string): Map<string, string> {
  const pairs = new Map<string, string>()
  for (const piece of text.split(";")) {
    const separator = piece.indexOf("=")
    if (separator === -1) continue
    const name = piece.slice(0, separator).trim()
    let value = piece.slice(separator + 1).trim()
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
    if (name !== "" && value !== "") pairs.set(name, value)
  }
  return pairs
}
