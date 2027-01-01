import { handToApp, inApp } from '../app/bridge';

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const mod = (e: { metaKey: boolean; ctrlKey: boolean }) => (isMac ? e.metaKey : e.ctrlKey);
export const MOD = isMac ? '⌘' : 'Ctrl';
/** the same modifier, spelled the way aria-keyshortcuts wants it */
export const MOD_KEY = isMac ? 'Meta' : 'Control';
export const ALT = isMac ? '⌥' : 'Alt';

/**
 * Whether a key belongs to an input method: the Enter that accepts a Japanese or Chinese word, the arrows
 * through its candidates. A field that acts on keys leaves these alone. Safari ends the composition before
 * its keydown, which only the key code 229 then gives away.
 */
export const composing = (e: KeyboardEvent | { nativeEvent: KeyboardEvent }) => {
  const k = 'nativeEvent' in e ? e.nativeEvent : e;
  return k.isComposing || k.keyCode === 229;
};

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ');

/** The overlays that take the keyboard while they're open: the palette (and pickers laid out like it), a modal,
    the context menu, a native modal dialog. */
const KEYBOARD_OVERLAYS = '.palette, .modal, .context-menu, dialog[open]';

/**
 * Whether one of those overlays is open, other than the caller's own (`self`, an element inside it or the
 * overlay itself). A popover's window-level key listener yields to it, so a key meant for the palette opened
 * over the popover isn't also, or instead, taken by the popover.
 */
export function keyboardOverlayOpen(self?: Element | null): boolean {
  for (const el of document.querySelectorAll(KEYBOARD_OVERLAYS)) if (!self || !(el === self || el.contains(self) || self.contains(el))) return true;
  return false;
}

/**
 * For the part of a row that the keyboard should reach when the row itself can't be a <button> (it holds other
 * buttons, or it's dragged): focusable, announced as a link or a button, and Enter (Space too, for a button)
 * clicks it. The click bubbles to the row's own handler, so a mouse and a keyboard do the same thing.
 */
export function pressable(role: 'link' | 'button' = 'button') {
  return {
    role,
    tabIndex: 0,
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || (role === 'button' && e.key === ' ')) {
        e.preventDefault();
        e.currentTarget.click();
      }
    },
  } as const;
}

/** pixel position of a caret index inside a textarea (mirror-div technique) */
export function caretCoords(el: HTMLTextAreaElement, pos: number): { top: number; left: number; height: number } {
  const div = document.createElement('div');
  const style = getComputedStyle(el);
  const props = [
    'boxSizing', 'width', 'height', 'overflowX', 'overflowY', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'fontStyle', 'fontVariant', 'fontWeight', 'fontStretch', 'fontSize',
    'lineHeight', 'fontFamily', 'textAlign', 'textTransform', 'textIndent', 'letterSpacing', 'wordSpacing', 'tabSize', 'whiteSpace', 'wordBreak', 'overflowWrap',
  ] as const;
  for (const p of props) (div.style as unknown as Record<string, string>)[p] = style[p] as string;
  div.style.position = 'absolute';
  div.style.visibility = 'hidden';
  div.style.top = '0';
  div.style.left = '-9999px';
  div.style.height = 'auto';
  div.textContent = el.value.slice(0, pos);
  const span = document.createElement('span');
  span.textContent = el.value.slice(pos) || '.';
  div.appendChild(span);
  document.body.appendChild(div);
  const lh = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5;
  const r = { top: span.offsetTop, left: span.offsetLeft, height: lh };
  document.body.removeChild(div);
  return r;
}

export function autosize(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = '0px';
  el.style.height = el.scrollHeight + 'px';
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .map((s) => s[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

export function timeAgo(ts: number) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  if (s < 86400 * 7) return Math.floor(s / 86400) + 'd ago';
  return new Date(ts).toLocaleDateString();
}

export function download(name: string, data: string | Blob, type = 'text/plain') {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  if (inApp) return void handToApp(blob, name, 'save');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function fuzzyScore(q: string, s: string): number {
  q = q.toLowerCase();
  s = s.toLowerCase();
  if (!q) return 1;
  if (s === q) return 1000;
  if (s.startsWith(q)) return 500 - s.length;
  const i = s.indexOf(q);
  if (i >= 0) return 300 - i - s.length / 10;
  // subsequence
  let j = 0;
  let score = 0;
  for (let k = 0; k < s.length && j < q.length; k++) {
    if (s[k] === q[j]) {
      score += k > 0 && /\W/.test(s[k - 1]) ? 5 : 1;
      j++;
    }
  }
  return j === q.length ? score : -1;
}
