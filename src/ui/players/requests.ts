import { errorMessage } from '@/core/errors';

/** Where the DM reviews player requests; every notice points there. */
const WHERE = 'see Requests on the Play page';

/**
 * Toast for player requests that just arrived (sheet edits waiting for the DM, pictures): the edit's own text or
 * who sent the picture for one, a count for more; null for none.
 */
export function requestNotice(
  edits: readonly { text: string }[],
  uploads: readonly { view: string }[],
  nameOf: (view: string) => string,
): string | null {
  const total = edits.length + uploads.length;
  const [edit] = edits;
  const [upload] = uploads;
  const what =
    total === 0
      ? null
      : total > 1
        ? `${total} player requests are waiting`
        : edit
          ? `To accept: ${edit.text}`
          : `${nameOf(upload!.view)} sent a picture`;
  return what === null ? null : `${what}; ${WHERE}`;
}

/** Runs `run` for each item one after another; a failure does not stop the rest. `errors` holds each reason once. */
export async function runEach<T>(
  items: readonly T[],
  run: (item: T) => Promise<unknown>,
): Promise<{ done: number; errors: unknown[] }> {
  let done = 0;
  const errors = new Map<string, unknown>();
  for (const item of items) {
    try {
      await run(item);
      done += 1;
    } catch (error) {
      errors.set(errorMessage(error), error);
    }
  }
  return { done, errors: [...errors.values()] };
}
