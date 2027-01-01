// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { keyboardOverlayOpen } from '../src/ui/util';
import { LinkEditorHost, openLinkEditor } from '../src/ui/LinkEditor';
import { ScenePicker } from '../src/ui/illustrations/Illustration';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => document.body.replaceChildren());

const overlay = (cls: string) => {
  const el = document.createElement('div');
  el.className = cls;
  document.body.appendChild(el);
  return el;
};

it('tells whether another keyboard overlay is open, not counting the caller’s own', () => {
  expect(keyboardOverlayOpen()).toBe(false);
  const picker = overlay('palette page-picker');
  const inner = picker.appendChild(document.createElement('input'));
  expect(keyboardOverlayOpen()).toBe(true);
  expect(keyboardOverlayOpen(picker)).toBe(false);
  expect(keyboardOverlayOpen(inner)).toBe(false);
  overlay('modal');
  expect(keyboardOverlayOpen(picker)).toBe(true);
});

it('leaves Escape to a palette opened over the link editor', async () => {
  const root = createRoot(document.createElement('div'));
  const onCancel = vi.fn();
  const escape = () =>
    act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    });
  try {
    await act(async () => root.render(createElement(LinkEditorHost)));
    await act(async () => openLinkEditor({ label: 'a', href: 'https://a.test', anchor: new DOMRect(), onSave: () => {}, onCancel }));
    expect(document.querySelector('.link-editor')).not.toBeNull();
    const palette = overlay('palette');
    await escape();
    expect(onCancel).not.toHaveBeenCalled();
    expect(document.querySelector('.link-editor')).not.toBeNull();
    palette.remove();
    await escape();
    expect(onCancel).toHaveBeenCalledOnce();
    expect(document.querySelector('.link-editor')).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});

it('leaves Escape to a palette opened over the illustration picker', async () => {
  const root = createRoot(document.createElement('div'));
  const anchor = document.body.appendChild(document.createElement('button'));
  const close = vi.fn();
  const escape = () =>
    act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    });
  try {
    await act(async () => root.render(createElement(ScenePicker, { anchor, value: null, title: 'Garden', onPick: () => {}, close })));
    const palette = overlay('palette');
    await escape();
    expect(close).not.toHaveBeenCalled();
    palette.remove();
    await escape();
    expect(close).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
  }
});
