// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { garden, usePlantActivity } from '../src/ui/plant/activity';
import { JournalPlant } from '../src/ui/plant/JournalPlant';
import { seed, type Plant } from '../src/ui/plant/growth';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let panel: HTMLDivElement;
let editor: HTMLDivElement;
let saved: Plant | undefined;
const save = vi.fn(async (_key: string, p: Plant) => {
  saved = p;
});

function Harness({ enabled }: { enabled: boolean }) {
  usePlantActivity(enabled);
  return createElement(JournalPlant);
}

const render = (enabled: boolean) =>
  act(async () => {
    root.render(createElement(Harness, { enabled }));
  });

beforeEach(() => {
  saved = undefined;
  save.mockClear();
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('local'), app.me, () => {});
  app.db = { getMeta: async () => saved, setMeta: save } as unknown as typeof app.db;
  panel = document.createElement('div');
  panel.className = 'panel';
  panel.innerHTML = '<div class="panel-scroll"><div class="journal-stream"><div class="content lex"></div></div></div><div class="mount"></div>';
  editor = panel.querySelector('.lex')!;
  document.body.appendChild(panel);
  root = createRoot(panel.querySelector('.mount')!);
});

afterEach(() => {
  act(() => root.unmount());
  panel.remove();
});

it('counts a visit on interaction, survives remounts, and unsubscribes when disabled', async () => {
  await render(true);
  expect(garden.get()?.plant).toEqual(seed);
  expect(save).not.toHaveBeenCalled();
  const interact = () => editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  act(() => {
    interact();
    interact();
  });
  expect(save).toHaveBeenCalledOnce();
  expect(saved?.days).toBe(1);
  await render(false);
  expect(garden.get()).toBeNull();
  expect(panel.querySelector('.plant-trigger')).toBeNull();
  const pageId = app.ws.journal().id;
  app.ws.createBlock({ pageId }, { text: 'A day in the garden' });
  interact();
  expect(save).toHaveBeenCalledOnce();
  await render(true);
  expect(garden.get()?.plant).toEqual(saved);
  act(() => {
    app.ws.createBlock({ pageId }, { text: 'New leaves' });
  });
  expect(save).toHaveBeenCalledTimes(2);
  expect(saved?.lines).toHaveLength(1);
});

it('encourages regular writing without giving the reader a line quota', async () => {
  const pageId = app.ws.journal().id;
  await render(true);
  act(() => {
    app.ws.createBlock({ pageId }, { text: 'A quiet morning' });
    panel.querySelector<HTMLButtonElement>('.plant-trigger')!.click();
  });
  const tip = panel.querySelector('.plant-details p')!.textContent;
  expect(tip).toContain('journal');
  expect(tip).not.toMatch(/\d|\blines?\b|\bweek\b/i);
});

it('keeps the preview separate from the journal and throttles watering while typing', async () => {
  await render(true);
  const click = (selector: string) =>
    act(() => {
      panel.querySelector<HTMLButtonElement>(selector)!.click();
    });
  click('.plant-trigger');
  click('.plant-footer .bare-btn');
  const timeline = panel.querySelector<HTMLInputElement>('.plant-timeline input')!;
  expect(timeline.value).toBe('5');
  expect(panel.querySelector('.plant-landscape strong')?.textContent).toBe('Drooping');
  click('[aria-label="Next preview day"]');
  expect(panel.querySelector('.plant-landscape strong')?.textContent).toBe('Perking up');
  expect(timeline.getAttribute('aria-valuetext')).toBe('Day 6 · Writing, Perking up');
  const select = panel.querySelector('.plant-timeline')!.querySelector('select')!;
  act(() => {
    select.value = 'A late rescue';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(timeline.value).toBe('18');
  expect(timeline.max).toBe('25');
  click('[aria-label="Next preview day"]');
  expect(panel.querySelector('.plant-landscape strong')?.textContent).toBe('Reviving');
  click('.plant-footer button:last-child');
  expect(panel.querySelector('.plant-guide .sage-watering')).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(panel.querySelector('.plant-guide')).toBeNull();
  const type = (data: string) =>
    act(() => {
      editor.dispatchEvent(new InputEvent('input', { data, bubbles: true }));
    });
  type('ab');
  expect(panel.querySelector('.sage-watering')).toBeNull();
  type('c');
  const can = panel.querySelector('.sage-watering');
  expect(can).toBeTruthy();
  type('a'.repeat(50));
  expect(panel.querySelector('.sage-watering')).toBe(can);
});
