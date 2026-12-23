import type { KeyboardEvent } from 'react';

const FOCUSABLE =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, ' +
  'a[href], [tabindex]';

/** What Tab reaches inside `root`, in order; controls in a closed `<details>` or otherwise hidden stay out. */
function tabStops(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && el.checkVisibility());
}

/** Focuses the first control Tab reaches that matches the earliest of `selectors`, else `box` itself. */
export function focusInto(box: HTMLElement, selectors: readonly string[]): void {
  const stops = tabStops(box);
  const wanted = selectors.map((s) => stops.find((el) => el.matches(s))).find((el) => el !== undefined);
  // The page must not scroll to a panel that is placed on screen anyway.
  (wanted ?? box).focus({ preventScroll: true });
}

/**
 * Keeps Tab inside the box it is a key handler of: from the last control to the first and back. The box itself
 * holds the focus while it has no control to give it to.
 */
export function trapTab(event: KeyboardEvent<HTMLElement>): void {
  const box = event.currentTarget;
  const active = document.activeElement;
  // Key events of a dialog opened from inside bubble here through React.
  if (event.key === 'Tab' && box.contains(active)) {
    const stops = tabStops(box);
    const [first, last] = [stops[0], stops.at(-1)];
    const leaves = event.shiftKey ? active === first || active === box : active === last || stops.length === 0;
    if (leaves) {
      event.preventDefault();
      ((event.shiftKey ? last : first) ?? box).focus();
    }
  }
}
