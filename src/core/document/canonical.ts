/** Orders two strings by code unit; the one order every key sort here uses. */
export function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** `value` with the keys of every object sorted by code unit, so that equal values write the same JSON in any key order. */
function sortKeys(_key: string, value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => compareCodeUnits(a, b)))
}

/** `value` as compact JSON with the keys of every object sorted by code unit; arrays keep their order. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, sortKeys) ?? "null"
}

/** Whether `a` and `b` are the same JSON value, whatever the order of their keys. */
export function sameJson(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b)
}
