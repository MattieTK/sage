// @vitest-environment happy-dom
import { act, createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import { closeMenu, ContextMenuHost, openMenu } from '../src/ui/Menu';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('executes a keyboard menu choice exactly once, even in Strict Mode', async () => {
  const root = createRoot(document.createElement('div'));
  const first = vi.fn();
  const second = vi.fn();
  const key = (key: string) => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key })); });
  try {
    await act(async () => root.render(createElement(StrictMode, null, createElement(ContextMenuHost))));
    await act(async () => openMenu(new DOMRect(), [
      { id: 'title', head: true, label: 'Move to' },
      { id: 'a', label: 'First', run: first },
      { id: 'b', label: 'Second', run: second },
    ]));
    await key('ArrowDown');
    await key('Enter');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
    expect(document.querySelector('.context-menu')).toBeNull();
  } finally {
    await act(async () => { closeMenu(); root.unmount(); });
  }
});

const press = (key: string) => act(async () => {
  const event = new KeyboardEvent('keydown', { key, cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
});

async function nestedMenu() {
  const root = createRoot(document.createElement('div'));
  const markdown = vi.fn();
  const reference = vi.fn();
  await act(async () => root.render(createElement(StrictMode, null, createElement(ContextMenuHost))));
  await act(async () => openMenu(new DOMRect(), [
    { id: 'open', label: 'Open aside', wideOnly: true },
    { id: 'copy', label: 'Copy as', submenu: [
      { id: 'md', label: 'Markdown', run: markdown },
      { id: 'ref', label: 'Reference', run: reference },
    ] },
  ]));
  return { markdown, reference, unmount: () => act(async () => { closeMenu(); root.unmount(); }) };
}

it('enters and leaves a submenu without losing the selected parent or running a command twice', async () => {
  const menu = await nestedMenu();
  try {
    await press('ArrowDown');
    await press('ArrowRight');
    expect(document.querySelector('.menu-flyout .active')?.textContent).toBe('Markdown');
    await press('ArrowLeft');
    expect(document.querySelector('.menu-flyout')).toBeNull();
    expect(document.querySelector('.context-menu .active')?.textContent).toBe('Copy as');
    await press('Enter');
    await press('ArrowDown');
    await press('Enter');
    expect(menu.reference).toHaveBeenCalledOnce();
    expect(menu.markdown).not.toHaveBeenCalled();
    expect(document.querySelector('.context-menu')).toBeNull();
  } finally { await menu.unmount(); }
});

it('searches across branches, handles zero results and clears search before closing', async () => {
  const menu = await nestedMenu();
  try {
    for (const letter of 'zzz') await press(letter);
    await press('Enter');
    expect(document.querySelector('.menu-empty')).not.toBeNull();
    await press('Escape');
    expect(document.querySelectorAll('.context-menu .menu-item')).toHaveLength(2);
    await press('ArrowDown');
    await press('ArrowRight');
    for (const letter of 'copy markx') await press(letter);
    await press('Backspace');
    expect(document.querySelector('.menu-flyout')).toBeNull();
    expect(document.querySelector('.menu-item .sub')?.textContent).toBe('Copy as');
    await press('Enter');
    expect(menu.markdown).toHaveBeenCalledOnce();
    expect(menu.reference).not.toHaveBeenCalled();
  } finally { await menu.unmount(); }
});

it('drills into a single mobile sheet, returns to the parent and omits desktop-only actions', async () => {
  const real = window.matchMedia.bind(window);
  const mq = vi.spyOn(window, 'matchMedia').mockImplementation(() => real('(min-width: 0px)'));
  const menu = await nestedMenu();
  try {
    expect(document.querySelectorAll('.sheet .menu-item')).toHaveLength(1);
    await act(async () => {
      document.querySelector('.sheet .menu-item')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(document.querySelectorAll('.context-menu')).toHaveLength(1);
    expect(document.querySelector('.menu-back')?.textContent).toBe('Copy as');
    await act(async () => document.querySelector<HTMLButtonElement>('.menu-back')!.click());
    expect(document.querySelector('.sheet .menu-item')?.textContent).toBe('Copy as');
    expect(menu.markdown).not.toHaveBeenCalled();
  } finally { await menu.unmount(); mq.mockRestore(); }
});

it('closes and yields keyboard input when a palette opens above the menu', async () => {
  const menu = await nestedMenu();
  const palette = document.createElement('div');
  palette.className = 'palette';
  try {
    await act(async () => {
      document.body.appendChild(palette);
      await Promise.resolve();
    });
    expect(document.querySelector('.context-menu')).toBeNull();
    const ev = new KeyboardEvent('keydown', { key: 'd', cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
  } finally {
    palette.remove();
    await menu.unmount();
  }
});

it('toggles closed when clicking the same trigger button a second time', async () => {
  const root = createRoot(document.createElement('div'));
  const btn = document.createElement('button');
  document.body.appendChild(btn);
  const items = [{ id: 'a', label: 'Action' }];
  try {
    await act(async () => root.render(createElement(StrictMode, null, createElement(ContextMenuHost))));
    await act(async () => openMenu(new DOMRect(), items, { target: btn }));
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(document.querySelector('.context-menu')).not.toBeNull();
    // Simulate a second click on the trigger button: mousedown closes via Popover, click calls openMenu again.
    await act(async () => {
      btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    });
    await act(async () => openMenu(new DOMRect(), items, { target: btn }));
    expect(document.querySelector('.context-menu')).toBeNull();
    // Third click re-opens cleanly.
    await act(async () => openMenu(new DOMRect(), items, { target: btn }));
    expect(document.querySelector('.context-menu')).not.toBeNull();
  } finally {
    btn.remove();
    await act(async () => { closeMenu(); root.unmount(); });
  }
});
