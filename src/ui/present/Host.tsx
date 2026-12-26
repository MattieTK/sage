// The way into presenting: the shortcut, the menu entries and commands, and the presenter itself, whose
// code is fetched the first time something is presented.
import { Suspense, useEffect } from 'react';
import { useHotkey } from '@tanstack/react-hotkeys';
import type { Block, Page } from '../../../shared/types';
import { app } from '../../client/app';
import { useObservable } from '../../client/observable';
import type { Command } from '../../plugins/host';
import { Boundary, lazyWithRetry } from '../Boundary';
import type { MenuItem } from '../Menu';
import { shownOutline } from '../PageOutline';
import { isMac } from '../util';
import { present, presentFromAddress, presenting, stopPresenting, watchAddress } from './state';

const Presenter = lazyWithRetry(() => import('./Presenter'));
/** fetched while the app is idle, so presenting works offline before it's ever been used */
export const warmPresenter = () => void Presenter.preload();

export const PRESENT_KEY = isMac ? '⌘⌥P' : 'Ctrl+Alt+P';

/** Present what the active panel shows, from the line the caret or the selection is in (else from the start). */
export function presentHere() {
  if (presenting.get()) return;
  const u = app.ui.get();
  present(null, { at: u.editing?.blockId ?? u.selection?.ids[0] ?? null });
}

/** the page menu's entry */
export function presentPageItems(page: Page): MenuItem[] {
  if (page.deleted) return [];
  return [{ id: 'present', label: 'Present', icon: 'ti-presentation', kbd: PRESENT_KEY, run: () => void present(page.id) }];
}

/** a line's menu entry: the deck of its page, opened at the slide the line is on */
export function presentLineItems(b: Block): MenuItem[] {
  return [{ id: 'present', label: 'Present from here', icon: 'ti-presentation', run: () => void present(b.pageId, { at: b.id }) }];
}

export function presentCommands(): Command[] {
  const at = shownOutline();
  if (!at) return [];
  return [{ id: 'page:present', label: at.rootId ? 'Present this line as slides' : 'Present this page as slides', icon: 'ti-presentation', shortcut: PRESENT_KEY, owner: 'core', group: 'Page', run: () => presentHere() }];
}

export function PresentHost() {
  const on = useObservable(presenting, (p) => !!p);
  useHotkey('Mod+Alt+P', () => presentHere(), { ignoreInputs: false });
  useEffect(() => {
    // after the address has been read into the panel's route (a parent's effect, which runs after this one)
    const t = setTimeout(presentFromAddress, 0);
    const stop = watchAddress();
    return () => {
      clearTimeout(t);
      stop();
    };
  }, []);
  // the panel went to another page: the presentation was of the one it showed
  const route = useObservable(app.ui, (u) => u.panels[u.active]?.route);
  useEffect(() => {
    const p = presenting.get();
    if (p && shownOutline()?.pageId !== p.pageId) stopPresenting({ navigated: true });
  }, [route]);
  if (!on) return null;
  return (
    <Boundary area="The presentation" className="present-failed" onClose={() => stopPresenting()}>
      <Suspense fallback={null}>
        <Presenter />
      </Suspense>
    </Boundary>
  );
}
