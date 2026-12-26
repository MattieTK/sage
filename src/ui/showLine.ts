import { app, type Route } from '../client/app';

/**
 * Go to a page and show one of its lines: scrolled into view and selected, so the eye lands on it.
 * The page draws after the route changes, so this waits a few frames for the line to be there.
 */
export function showLine(route: Route, blockId: string) {
  app.navigate(route);
  let tries = 0;
  const look = () => {
    // the line as the page shows it in the panel just navigated, not a copy of it in a query or another panel
    const el = [...document.querySelectorAll<HTMLElement>(`.panel:not(.inactive) [data-id="${CSS.escape(blockId)}"]`)].find((x) => !x.closest('.query-box, .embed-box'));
    if (el?.dataset.key) {
      app.select(el.dataset.key, [blockId]);
      // a line taller than half the window (a query with its results) shows from its top, not its middle
      el.scrollIntoView({ block: el.getBoundingClientRect().height > window.innerHeight / 2 ? 'start' : 'center' });
    } else if (tries++ < 30) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
