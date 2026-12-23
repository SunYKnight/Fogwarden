/** Where this device remembers hints it already showed. */
export const POINT_HINT_KEY = 'fogwarden.hint.point';

/**
 * Whether the hint under `key` is new on this device; marks it as shown, so the next call (and the next page
 * load) says no.
 */
export function takeHint(storage: Pick<Storage, 'getItem' | 'setItem'>, key: string): boolean {
  const fresh = storage.getItem(key) === null;
  if (fresh) storage.setItem(key, 'shown');
  return fresh;
}
