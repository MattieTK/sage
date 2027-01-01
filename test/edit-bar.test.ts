// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { Store } from '../shared/store';
import { app } from '../src/client/app';
import { NARROW, TOUCH, visibleBottom } from '../src/client/media';
import { Panels } from '../src/ui/Panel';
import { activeEditor } from '../src/ui/outliner/active';

vi.mock('../src/ui/PageView', () => ({ PageView: () => null }));

afterEach(() => {
  activeEditor.set(null);
  app.stopEditing();
  vi.unstubAllGlobals();
});

it('puts one touch toolbar in the active header and lets WebKit dispatch a tap without moving focus', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === TOUCH, addEventListener() {}, removeEventListener() {} }));
  app.store = new Store();
  app.ui.update({
    panels: ['left', 'right'].map(id => ({ id, route: { kind: 'page', pageId: id }, back: [], fwd: [] })),
    active: 1,
  });
  const type = vi.fn();
  activeEditor.set({ key: 'right', block: vi.fn(), caret: () => 0, type, format: vi.fn() });
  app.edit('right', 'line');
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(Panels)));
    expect(host.querySelectorAll('.edit-bar')).toHaveLength(1);
    const link = host.querySelector<HTMLButtonElement>('[data-panel="1"] .panel-top .edit-bar [aria-label="Link to a page"]')!;
    expect(link.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch' }))).toBe(true);
    expect(link.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(false);
    link.click();
    expect(type).toHaveBeenCalledWith('[[');
    await act(async () => app.stopEditing());
    expect(host.querySelector('.edit-bar')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('keeps tablet caret and popup space below the header but stops above the phone toolbar', () => {
  const bar = document.body.appendChild(document.createElement('div'));
  bar.className = 'edit-bar';
  vi.stubGlobal('visualViewport', { height: 752, offsetTop: 12 });
  try {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === TOUCH }));
    bar.getBoundingClientRect = () => new DOMRect(542, 8, 580, 38);
    expect(visibleBottom()).toBe(764);
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === TOUCH || query === NARROW }));
    bar.getBoundingClientRect = () => new DOMRect(0, 717, 390, 47);
    expect(visibleBottom()).toBe(717);
  } finally {
    bar.remove();
  }
});
