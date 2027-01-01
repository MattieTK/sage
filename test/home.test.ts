// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Home from '../src/home/Home';
import { paths } from '../src/home/site/catalogue';

let root: Root;
const signIn = vi.fn();
const tryLocal = vi.fn();
const render = (hasWorkspace = false) => act(async () => root.render(createElement(Home, {
  signIn, tryLocal, hasWorkspace, busy: false, error: null,
})));
const button = (label: string) => Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim().startsWith(label))!;
const click = (target: HTMLElement) => act(async () => target.click());

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('draws the built-in landscape when the installation has no homepage image', () => {
  const scene = document.querySelector<HTMLElement>('.hm-valley')!;
  expect(!!scene.style.backgroundImage).toBe(!scene.querySelector('.valley-cover svg'));
});

it('offers GitHub and device-only entry, and returns existing users to their workspace', async () => {
  await click(button('Sign in'));
  await click(button('Get started with GitHub'));
  await click(button('Try without an account'));
  expect(signIn).toHaveBeenCalledTimes(2);
  expect(tryLocal).toHaveBeenCalledOnce();
  await render(true);
  expect(document.querySelector('header a.hm-login')?.getAttribute('href')).toBe('/');
  expect(button('Get started')).toBeUndefined();
});

it('isolates the sample from the signed-in app and resets it by replacing the frame', async () => {
  const frame = () => document.querySelector('#product iframe');
  const original = frame();
  expect(original?.getAttribute('sandbox')).toBe('allow-scripts');
  expect(original?.getAttribute('src')).toBe('/demo');
  await click(button('Reset'));
  expect(frame()).not.toBe(original);
  expect(tryLocal).not.toHaveBeenCalled();
  expect(signIn).not.toHaveBeenCalled();
});

it('leads on to the guides and use cases, and keeps privacy answers available', async () => {
  const links = Array.from(document.querySelectorAll('#guides a'), a => a.getAttribute('href'));
  expect(links).toEqual(paths.filter(p => /^\/(guides|use-cases)\/./.test(p)).sort((a, b) => Number(b.startsWith('/guides')) - Number(a.startsWith('/guides'))));
  await click(button('Who can read'));
  expect(document.querySelector('#faq')?.textContent).toContain('not end-to-end encrypted');
});

it('distinguishes hosted sign-in, the Cloudflare setup guide and a local workspace', async () => {
  expect(document.querySelector('#hosting')).toBeNull();
  expect(document.querySelector('a[href="/privacy"]')).toBeNull();
  vi.stubGlobal('__SAGE_HOSTED__', true);
  await render();
  expect(document.querySelector('.hm-copy a[href="#hosting"]')?.textContent).toContain('Self-host');
  expect(document.querySelector('#hosting a[href="/guides/self-host"]')?.textContent).toContain('set it up');
  expect(document.querySelector('.hm-copy a[href="/privacy"]')).toBeTruthy();
  expect(document.querySelector('footer a[href="/terms"]')).toBeTruthy();
  expect(document.querySelector('#hosting')?.textContent).toContain('It’s free, with limits');
  expect(document.body.textContent).not.toMatch(/\b(is run|operated) by\b/);
  expect(document.querySelector('table')).toBeNull();
  await click(button('Start on sage.tk.gg'));
  expect(signIn).toHaveBeenCalledOnce();
  await click(button('Try without an account'));
  expect(tryLocal).toHaveBeenCalledOnce();
  await render(true);
  expect(button('Start on sage.tk.gg')).toBeUndefined();
  expect(document.querySelector('#hosting .hm-login')?.getAttribute('href')).toBe('/');
});

it('supports manual story chapters without scroll animation and opens the real sandboxed suggestion', async () => {
  const stage = document.querySelector('.hm-scene')!;
  const frame = document.querySelector('iframe')!;
  // The test DOM disables frame loading. Supply only the public postMessage boundary.
  const send = vi.fn();
  Object.defineProperty(frame, 'contentWindow', { value: { postMessage: send }, configurable: true });
  window.dispatchEvent(new MessageEvent('message', { data: 'sample-ready', source: frame.contentWindow }));
  const step = () => stage.getAttribute('data-step');
  const next = () => stage.querySelector<HTMLButtonElement>('.hm-next')!;
  const onTop = () => stage.querySelector('.hm-paper:not([data-turned])')?.textContent;
  // What Maya asked for is in the first day's notes, comes back overnight and is agreed when you meet.
  expect(onTop()).toContain('Wants to run the next workshop');
  await click(next());
  expect(step()).toBe('1');
  expect(onTop()).toContain('Monday, 22 June');
  expect(onTop()).not.toContain('Wants to run');
  expect(stage.querySelector('.hm-find')?.textContent).toContain('Wants to run the next workshop');
  await click(next());
  expect(step()).toBe('2');
  expect(onTop()).toContain('Maya’s running July’s workshop');
  expect(stage.querySelector('.hm-agent')?.textContent).toContain('On 8 June');
  await click(next());
  expect(send).toHaveBeenLastCalledWith('meeting', '*');
  expect(signIn).not.toHaveBeenCalled();
});

it('passes a night over two pages, then opens the same trip in the notebook', async () => {
  const frame = document.querySelector('iframe')!;
  const send = vi.fn();
  Object.defineProperty(frame, 'contentWindow', { value: { postMessage: send }, configurable: true });
  window.dispatchEvent(new MessageEvent('message', { data: 'sample-ready', source: frame.contentWindow }));
  const panel = document.querySelector<HTMLElement>('.hm-ahead')!;
  const agent = () => panel.querySelector('.hm-nightly')!.textContent;
  // Without motion it starts where the story ends.
  expect(panel.dataset.time).toBe('2');
  expect(agent()).toContain('a week before you fly');
  await click(button('Evening'));
  expect(panel.dataset.time).toBe('0');
  expect(agent()).toContain('Every night at 02:00');
  await click(button('Overnight'));
  expect(agent()).toContain('Reading Household');
  await click(button('Morning'));
  expect(panel.querySelector('.hm-added')?.textContent).toContain('Renew passport');
  await click(button('Open it in the notebook'));
  expect(send).toHaveBeenLastCalledWith('trip', '*');
});

it('opens the requested block example even when the sample is still loading', async () => {
  const frame = document.querySelector('iframe')!;
  const send = vi.fn();
  Object.defineProperty(frame, 'contentWindow', { value: { postMessage: send }, configurable: true });
  const examples = Array.from(document.querySelectorAll<HTMLButtonElement>('.hm-examples button'));
  await click(examples[1]);
  await click(examples[3]);
  expect(send).not.toHaveBeenCalled();
  window.dispatchEvent(new MessageEvent('message', { data: 'sample-ready', source: frame.contentWindow }));
  expect(send.mock.calls).toEqual([['artifact', '*']]);
  expect(document.querySelector('.hm-tip')?.textContent).toContain('Vote');
  for (const [i, action] of ['tasks', 'headings', 'properties', 'artifact'].entries()) {
    await click(examples[i]);
    expect(send).toHaveBeenLastCalledWith(action, '*');
    expect(examples[i].getAttribute('aria-pressed')).toBe('true');
  }
  await click(button('Reset'));
  expect(examples[0].getAttribute('aria-pressed')).toBe('true');
});

it('uses just the selected notes for the example plan', async () => {
  const [guests, notes, feedback] = document.querySelectorAll<HTMLButtonElement>('#knowledge button');
  const answer = () => document.querySelector('.hm-reply')?.textContent;
  expect(answer()).toContain('three groups of four');
  expect(answer()).not.toContain('ten minutes');
  await click(feedback);
  expect(answer()).toContain('ten minutes');
  await click(guests);
  expect(answer()).not.toContain('four');
  expect(answer()).toContain('small groups');
  await click(notes);
  expect(answer()).not.toContain('groups');
  await click(feedback);
  expect(answer()).toContain('How many people');
  expect(signIn).not.toHaveBeenCalled();
});

it('distinguishes personal MCP connections from browser plugins', async () => {
  const example = () => document.querySelector('.hm-exchange')?.textContent;
  expect(example()).toContain('Pull requests');
  await click(button('Plugin'));
  expect(example()).toContain('Browser plugin');
  expect(example()).toContain('Edit chat');
  expect(example()).not.toContain('Personal agent');
  await click(button('Linear'));
  expect(example()).toContain('MCP');
  expect(example()).toContain('Personal agent');
  expect(example()).toContain('Project issues');
  expect(tryLocal).not.toHaveBeenCalled();
});

it('previews the same project tools via MCP and CLI and runs only on request', async () => {
  const frame = document.querySelector('iframe')!;
  const send = vi.fn();
  Object.defineProperty(frame, 'contentWindow', { value: { postMessage: send }, configurable: true });
  window.dispatchEvent(new MessageEvent('message', { data: 'sample-ready', source: frame.contentWindow }));
  const tool = () => document.querySelector('.hm-run-tools code')?.textContent;
  const output = () => document.querySelector('.hm-output')?.textContent;
  expect(tool()).toBe('create_artifact');
  await click(button('Read the notes'));
  expect(tool()).toBe('get_page');
  expect(output()).toContain('Small groups');
  await click(button('CLI'));
  expect(tool()).toBe('sage call get_page');
  expect(document.querySelector('.hm-connect')?.textContent).toContain('sage connect');
  await click(button('Create a project'));
  expect(output()).toContain('Planned');
  await click(button('Format the page'));
  expect(document.querySelector('.hm-output strong')?.textContent).toBe('Before the session');
  await click(button('Add a to-do list'));
  expect(document.querySelectorAll('.hm-run-task')).toHaveLength(3);
  expect(output()).not.toContain('Discussion host poll');
  await click(button('Write an artifact'));
  expect(output()).toContain('Discussion host poll');
  expect(send).not.toHaveBeenCalled();
  await click(button('Try in Team notebook'));
  expect(send.mock.calls).toEqual([['plan', '*']]);
  expect(signIn).not.toHaveBeenCalled();
});

it('shows the whole project for reduced motion even when the card is entering the viewport', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const box = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return new DOMRect(0, this.matches('.hm-run-card') ? 700 : 0, this.matches('.hm-vine') ? 0 : 390, 844);
  });
  try {
    await act(async () => root.render(null));
    await render();
    expect(document.querySelector('.hm-run-tools code')?.textContent).toBe('create_artifact');
    await click(button('Read the notes'));
    expect(document.querySelector('.hm-run-tools code')?.textContent).toBe('get_page');
  } finally {
    box.mockRestore();
  }
});

it('names the outliner influences', () => {
  const sample = document.querySelector('#product')!.textContent;
  for (const name of ['Logseq', 'Notion', 'Obsidian']) expect(sample).toContain(name);
});

it('takes links to sections that have moved to the hosting choice', async () => {
  vi.stubGlobal('__SAGE_HOSTED__', true);
  await render();
  const seen: string[] = [];
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) { seen.push(this.id); });
  try {
    for (const hash of ['#install', '#compare', '#faq']) {
      location.hash = hash;
      window.dispatchEvent(new Event('hashchange'));
    }
    expect([...new Set(seen)]).toEqual(['hosting', 'faq']);
  } finally {
    location.hash = '';
    vi.restoreAllMocks();
  }
});

it('shows one line everywhere it belongs, ticks it once and starts a workspace with it', async () => {
  const input = document.querySelector<HTMLInputElement>('.hm-line input')!;
  const places = () => Array.from(document.querySelectorAll('.hm-places li[data-on] strong'), e => e.textContent);
  expect(places()).toEqual(['Journal', 'Tasks', 'Workshop', 'planning']);
  await click(document.querySelector<HTMLElement>('.hm-places [role=checkbox]')!);
  expect(Array.from(document.querySelectorAll('.hm-places [role=checkbox]'), e => e.getAttribute('aria-checked'))).toEqual(['true', 'true', 'true', 'true']);
  await click(button('#planning'));
  await click(button('[[Workshop]]'));
  expect(places()).toEqual(['Journal', 'Tasks']);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Lunch with [[Maya]]');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(places()).toEqual(['Journal', 'Maya']);
  await click(button('Keep this line'));
  expect(tryLocal).toHaveBeenCalledWith('- Lunch with [[Maya]]');
  // Someone with a workspace already has somewhere to write.
  await render(true);
  expect(button('Keep this line')).toBeUndefined();
});

it('keeps a changed status from one view of the pages to the next', async () => {
  const status = () => document.querySelector('[data-page=garden] .hm-status')?.textContent;
  expect(status()).toBe('Planned');
  await click(document.querySelector<HTMLElement>('[data-page=garden] button')!);
  for (const view of ['Table', 'Calendar', 'Gallery', 'Board']) {
    await click(Array.from(document.querySelectorAll<HTMLElement>('#organise .hm-parts button')).find(b => b.textContent === view)!);
    expect(document.querySelectorAll('.hm-stage [data-page]')).toHaveLength(5);
    expect(status()).toBe('In progress');
  }
  expect(document.querySelectorAll('.hm-columns > div')[1].querySelector('[data-page=garden]')).toBeTruthy();
});

it('works out, filters, restores and syncs in the small demos', async () => {
  expect(document.querySelector('.hm-sums output')?.textContent).toBe('96');
  await click(document.querySelector<HTMLElement>('[aria-label="More: people"]')!);
  expect(document.querySelector('.hm-sums output')?.textContent).toBe('104');
  await click(button('@todo @overdue'));
  expect(document.querySelectorAll('.hm-lists li')).toHaveLength(2);
  await click(document.querySelector<HTMLElement>('.hm-lists [role=checkbox]')!);
  expect(document.querySelectorAll('.hm-lists li')).toHaveLength(1);
  await click(button('Restore'));
  expect(document.querySelector('.hm-old-by')?.textContent).toContain('Restored');
  await click(button('Add a line'));
  expect(document.querySelector('.hm-offline [aria-live]')?.textContent).toContain('2 lines saved on this device');
  await click(button('Wi-Fi'));
  expect(document.querySelector('.hm-offline [aria-live]')?.textContent).toContain('Everything is synced');
});

it('links every public page from its menus and its footer', () => {
  for (const area of ['header', 'footer']) {
    const links = new Set(Array.from(document.querySelectorAll(area + ' a'), a => a.getAttribute('href')));
    for (const path of paths) expect(links, area).toContain(path);
  }
});
