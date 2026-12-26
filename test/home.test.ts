// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Home from '../src/home/Home';

let root: Root;
const signIn = vi.fn();
const tryLocal = vi.fn();
const render = (hasWorkspace = false) => act(async () => root.render(createElement(Home, {
  signIn, tryLocal, hasWorkspace, busy: false, error: null,
})));
const button = (label: string) => Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim().startsWith(label))!;
const click = (target: HTMLElement) => act(async () => target.click());
const choices = (area: string) => Array.from(document.querySelectorAll<HTMLInputElement>(area + ' input[type=checkbox]'));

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

it('tracks each guide separately, starts with agents and keeps privacy answers available', async () => {
  await click(choices('#guides')[0]);
  await click(button('Bring your notes over'));
  expect(document.querySelector('progress')?.value).toBe(0);
  await click(button('Work with an agent'));
  expect(document.querySelector('progress')?.value).toBe(1);
  await click(button('Who can read'));
  expect(document.querySelector('#faq')?.textContent).toContain('not end-to-end encrypted');
});

it('distinguishes hosted sign-in, the Cloudflare setup guide and a local workspace', async () => {
  expect(document.querySelector('#hosting')).toBeNull();
  expect(document.querySelector('a[href="/privacy"]')).toBeNull();
  vi.stubGlobal('__SAGE_HOSTED__', true);
  await render();
  expect(document.querySelector('.hm-copy a[href="#hosting"]')?.textContent).toContain('Self-host');
  expect(document.querySelector('#hosting a[href="#install"]')?.textContent).toContain('install from source');
  expect(document.querySelector('.hm-copy a[href="/privacy"]')).toBeTruthy();
  expect(document.querySelector('footer a[href="/terms"]')).toBeTruthy();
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
  await click(button('See how it works'));
  expect(stage.getAttribute('data-step')).toBe('1');
  await click(button('See what it found'));
  expect(stage.getAttribute('data-step')).toBe('2');
  expect(stage.querySelector('ins')?.textContent).toBe('12 seats');
  await click(button('Try the suggestion'));
  expect(send).toHaveBeenCalledWith('comment', '*');
  expect(signIn).not.toHaveBeenCalled();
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

it('names the outliner influences and shows private setup only on the hosted homepage', async () => {
  const sample = document.querySelector('#product')!.textContent;
  for (const name of ['Logseq', 'Notion', 'Obsidian']) expect(sample).toContain(name);
  expect(document.querySelector('#install')).toBeNull();
  vi.stubGlobal('__SAGE_HOSTED__', true);
  await render();
  expect(document.querySelector('a[href="#install"]')).toBeTruthy();
  const install = document.querySelector('#install')!;
  expect(install.textContent).toContain('open source under the MIT licence');
  expect(install.textContent).toContain('doesn’t include the Cloudflare installer');
  expect(install.querySelector('a[href="https://www.npmjs.com/package/@mattietk/sage"]')).toBeTruthy();
  expect(install.querySelector('a[href="https://github.com/MattieTK/sage"]')).toBeTruthy();
  expect(install.textContent).toContain('Your own server decrypts');
  expect(install.textContent).toContain('Workers AI is off by default');
  const commands = () => Array.from(install.querySelectorAll('code'), c => c.textContent);
  const clone = 'git clone https://github.com/MattieTK/sage.git && cd sage';
  expect(commands()).toEqual([clone, 'npm run cli:install', 'sage setup']);
  await click(button('Preview only'));
  expect(commands()).toEqual([clone, 'npm run cli:install', 'sage setup --plan']);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText);
  try {
    await click(install.querySelector<HTMLButtonElement>('button[aria-label="Copy sage setup --plan"]')!);
    expect(writeText).toHaveBeenCalledExactlyOnceWith('sage setup --plan');
    await click(button('Guided setup'));
    expect(commands()[2]).toBe('sage setup');
    expect(signIn).not.toHaveBeenCalled();
    expect(tryLocal).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});
