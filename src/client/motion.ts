// Motion between places (docs/motion.md). Going from page to page has none: it's instant. This is for the few
// moments when one whole surface takes over from another, where a cut reads as a glitch: the sidebar folding,
// another workspace, a pane of Settings on a phone, and the app opening after signing in.
import { isNarrow } from './media';
import type { Route } from './app';

export type Motion = 'sidebar' | 'workspace' | 'pane' | 'arrive';

/** which way it goes: `next` brings what's new in from the right, `prev` from the left */
export type Direction = 'next' | 'prev';

let latest = 0;

/**
 * Make `change` as a view transition: the browser keeps the old picture on screen until the change is done,
 * then plays the styles for `kind` (`:root[data-motion]` in styles.css). Only the parts those styles name are
 * pictures; the rest of the page stays live. Without support, or with nothing to see, the change is just made.
 * Reduced motion is the stylesheet's business: the change still swaps in one step, with nothing in between.
 *
 * Resolves when the change is made, not when the motion ends. Rendering waits for `change`, so it has to be
 * short: do the slow part (loading) first.
 */
export async function move(kind: Motion, change: () => void | Promise<void>, direction: Direction = 'next'): Promise<void> {
  if (typeof document === 'undefined' || !document.startViewTransition || document.visibilityState === 'hidden') return change();
  const id = ++latest;
  const root = document.documentElement;
  root.dataset.motion = kind;
  root.dataset.direction = direction;
  delete root.dataset.moved;
  const transition = document.startViewTransition(async () => {
    await change();
    // from here the styles name what's new: `:not([data-moved])` is only in the old picture
    if (id === latest) root.dataset.moved = '';
  });
  // skipped (another one started, the window was resized): the change is made all the same
  transition.ready.catch(() => {});
  const clear = () => {
    if (id !== latest) return;
    delete root.dataset.motion;
    delete root.dataset.direction;
    delete root.dataset.moved;
  };
  transition.finished.then(clear, clear);
  return transition.updateCallbackDone;
}

// A swipe back on a phone is drawn by the browser itself, so when the address changes because of one, the app
// has nothing left to animate. Registered before the router's own listener: app.ts loads first.
let drawnByBrowser = false;
if (typeof window !== 'undefined')
  window.addEventListener('popstate', (e) => {
    drawnByBrowser = !!(e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition;
    setTimeout(() => (drawnByBrowser = false));
  });

/** On a phone Settings is a list whose sections open on their own: opening one goes deeper, leaving it comes back. */
export function paneMove(from: Route | undefined, to: Route): Direction | null {
  if (from?.kind !== 'settings' || to.kind !== 'settings' || !from.tab === !to.tab || !isNarrow() || drawnByBrowser) return null;
  return to.tab ? 'next' : 'prev';
}
