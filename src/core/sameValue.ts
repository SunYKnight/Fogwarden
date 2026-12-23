/** Whether two JSON-like values hold the same content, whatever the order of their keys. */
export function sameValue(a: unknown, b: unknown): boolean {
  let same = a === b;
  if (!same && typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) {
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    const keys = Object.keys(left);
    same =
      Array.isArray(a) === Array.isArray(b) &&
      keys.length === Object.keys(right).length &&
      keys.every((k) => Object.hasOwn(right, k) && sameValue(left[k], right[k]));
  }
  return same;
}
