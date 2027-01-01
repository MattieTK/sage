// Android's Back: it closes what opened last, then goes where the panel's own back arrow goes. When there's nothing
// left to go back to, the app steps aside.
import { app } from '../client/app';
import { matches, NARROW } from '../client/media';

/** what can lie over a page. Each closes on Escape, the way it does on a keyboard. */
const OVER = 'dialog[open], .popover, .context-menu, .palette, .modal, .present, [role="dialog"], [role="menu"]';

const frame = () => new Promise(requestAnimationFrame);
const shown = (el: Element) => el.getClientRects().length > 0;

async function closeTopmost(): Promise<boolean> {
  const open = [...document.querySelectorAll<HTMLElement>(OVER)].filter(shown);
  // the one that opened last is the last in the page, and holds those drawn inside it
  const top = open.at(-1);
  if (!top) return false;
  const dialog = top.closest<HTMLDialogElement>('dialog[open]');
  const focused = document.activeElement;
  const target = dialog ?? (focused && top.contains(focused) ? focused : top);
  const event = dialog ? new Event('cancel', { cancelable: true }) : new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
  if (!target.dispatchEvent(event)) return true;
  await frame();
  await frame();
  // still there, and it didn't say it had done anything: don't leave the person stuck behind it
  return !top.isConnected || !shown(top);
}

export async function goBack(): Promise<boolean> {
  if (await closeTopmost()) return true;
  const { aiOpen, selection, sidebar, focusMode } = app.ui.get();
  if (aiOpen) return (app.ui.update({ aiOpen: false }), true);
  if (selection) return (app.ui.update({ selection: null }), true);
  if (sidebar && matches(NARROW)) return (app.toggleSidebar(false), true);
  if (focusMode) return (app.ui.update({ focusMode: false }), true);
  if (!app.workspaceId || !app.activePanel.back.length) return false;
  // `false` is a page with unsaved changes asking to stay: that's an answer too
  app.back();
  return true;
}
