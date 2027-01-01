// Sage inside its Android app: what the page does about what the app says, and what it tells the app about itself
// (bridge.ts is the channel between them).
import { app } from '../client/app';
import { matches, NARROW } from '../client/media';
import { pathToRoute } from '../client/url';
import { openQuickCapture } from '../ui/QuickCapture';
import { goBack } from './back';
import { inApp, listen, signInEnded, tell, type FromApp } from './bridge';
import { handUrlToApp } from './files';
import { keepOnPhone } from './keep';

const nameIn = (url: URL) => decodeURIComponent(url.pathname.split('/').pop() || 'file');

/** Links a web view would lose: files go to the app, and pages of Sage's own open here instead of in the browser. */
function onLink(e: MouseEvent) {
  const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!a || e.defaultPrevented) return;
  const url = new URL(a.href, location.href);
  const file = url.origin === location.origin && url.pathname.startsWith('/files/');
  if (file || url.protocol === 'blob:' || url.protocol === 'data:') {
    e.preventDefault();
    void handUrlToApp(a.href, a.download || nameIn(url), a.download ? 'save' : 'open');
  } else if (a.target === '_blank' && url.origin === location.origin && /^\/(settings|p|j|c|search|tasks|trash|graph|files)(\/|$)/.test(url.pathname)) {
    e.preventDefault();
    app.navigate(pathToRoute(url.pathname, url.search));
  }
}

/**
 * What's behind the bars at the top and bottom of the phone, and whether they need light icons. A screen with artwork
 * says so itself (`--edge-top`, `--edge-bottom` in app.css). Otherwise it's the page's own background, which changes
 * with the theme and with a plugin's styles.
 */
function showColours() {
  let last = '';
  const look = () => {
    const screen = document.querySelector('.palette.jump') ? null : document.querySelector('.app-gate, .sidebar:not(.away) .app-home');
    // on a tablet the sidebar and the status bar frame the page, and the phone's bars continue the frame
    const frame = matches(NARROW) ? null : document.querySelector('.statusbar');
    const page = getComputedStyle(frame ?? document.body).backgroundColor;
    const edge = (side: string) => (screen && getComputedStyle(screen).getPropertyValue('--edge-' + side).trim()) || page;
    // what's dimmed behind a menu or a dialog is dimmed to the edges of the phone
    const over = [...document.querySelectorAll('.overlay.dim, .sheet-backdrop, dialog[open]')].filter((el) => el.getClientRects().length).at(-1);
    const veil = over ? getComputedStyle(over, over.matches('dialog') ? '::backdrop' : null).backgroundColor : undefined;
    // a sheet stands on the bottom edge
    const up = over?.matches('.sheet-backdrop') ? over.nextElementSibling : null;
    const sheet = up ? getComputedStyle(up).backgroundColor : undefined;
    const colours = { top: edge('top'), bottom: edge('bottom'), dark: getComputedStyle(screen ?? document.documentElement).colorScheme.includes('dark'), veil, sheet };
    const now = JSON.stringify(colours);
    if (now === last) return;
    last = now;
    tell({ type: 'theme', ...colours });
  };
  const soon = () => requestAnimationFrame(look);
  soon();
  new MutationObserver(soon).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] });
  for (const el of [document.body, document.getElementById('root')!]) new MutationObserver(soon).observe(el, { childList: true });
  // a dialog opening or closing, wherever it is
  new MutationObserver(soon).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  app.ui.subscribe(soon);
  for (const q of ['(prefers-color-scheme: dark)', NARROW]) matchMedia(q).addEventListener('change', soon);
}

function hear(m: FromApp) {
  switch (m.type) {
    case 'back':
      return void goBack().then((went) => went || tell({ type: 'leave' }));
    case 'keyboard':
      return void document.documentElement.toggleAttribute('data-keyboard', m.open);
    case 'capture':
      return openQuickCapture({ title: m.title, text: m.text });
    case 'open':
      if (m.path === '/capture') return openQuickCapture({});
      if (m.path === '/search') return app.ui.update({ palette: { mode: 'jump' } });
      if (matches(NARROW)) app.toggleSidebar(false);
      return void app.navigate(pathToRoute(m.path, ''));
    case 'sign-in':
      return signInEnded(m.message);
  }
}

/** before the first render, so nothing is drawn as the website first */
export function startInApp() {
  if (!inApp) return;
  document.documentElement.dataset.app = 'android';
  void keepOnPhone().catch(() => {}); // the next start tries again
  listen(hear);
  document.addEventListener('click', onLink);
  showColours();
}

/** a workspace is open: what was shared from another app can go into it, and Back has somewhere to go */
export const readyInApp = () => tell({ type: 'ready' });
