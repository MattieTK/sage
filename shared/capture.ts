// Quick Capture: append a timestamped thought, link or task to a default destination (today's Journal,
// tomorrow, next Monday, a new page in the default collection, or any chosen page). Shared by the mobile
// FAB, PWA Web Share Target, Command Palette, REST /api/v1/capture (iOS Shortcuts / Siri / Raycast), and CLI.
import { isListed } from './archive';
import { parseInline } from './inline';
import { flagByMarker } from './types';
import type { Store } from './store';
import type { Workspace } from './workspace';
import { addDays, iso, parseDate, today, todayIso } from './dates';

export type CaptureTarget = 'today' | 'tomorrow' | 'next_monday' | 'new_page' | { pageId: string };

export const captureSettingKey = (userId: string) => `capture-target:${userId}`;

export function defaultCaptureTarget(store: Store, userId: string): CaptureTarget {
  const v = store.setting<CaptureTarget>(captureSettingKey(userId));
  if (!v) return 'today';
  if (v === 'today' || v === 'tomorrow' || v === 'next_monday' || v === 'new_page') return v;
  if (typeof v === 'object' && typeof v.pageId === 'string' && store.page(v.pageId)) return { pageId: v.pageId };
  return 'today';
}

export function setDefaultCaptureTarget(ws: Workspace, userId: string, target: CaptureTarget) {
  ws.setSetting(captureSettingKey(userId), target);
}

export function sameCaptureTarget(a: CaptureTarget, b: CaptureTarget): boolean {
  if (typeof a === 'string' && typeof b === 'string') return a === b;
  if (typeof a === 'object' && typeof b === 'object') return a.pageId === b.pageId;
  return false;
}

// Apply the button to the first line only. An explicit task status always wins.
export function asCaptureTask(text: string): string {
  const marker = /^(?:[-*+][ \t]+)?\[(.)\][ \t]+/.exec(text);
  if (marker && flagByMarker(marker[1])) return text;
  return text.replace(/^([-*+][ \t]+)?/, '$1[ ] ');
}

/** ISO date of the next Monday strictly after `from` (if today is Monday, returns next week's Monday). */
export function nextMondayIso(from: Date = today()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const dow = d.getDay(); // 0=Sun, 1=Mon, ...
  const delta = dow === 0 ? 1 : 8 - dow;
  return iso(addDays(d, delta));
}

/** HH:MM in 24h local time */
export function timePrefix(now: Date = new Date()): string {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

/**
 * Combine text, title and URL (from Web Share Target, iOS Shortcuts, or manual entry) into a clean
 * markdown capture payload, optionally prefixed with the current HH:MM timestamp.
 */
export function formatCaptureText(input: { text?: string; title?: string; url?: string; timestamp?: boolean; now?: Date }): string {
  const rawText = (input.text ?? '').trim();
  const rawTitle = (input.title ?? '').trim();
  const rawUrl = (input.url ?? '').trim();

  let body = rawText;
  if (rawUrl) {
    // avoid duplicating the URL if the shared text already contains it
    if (body.includes(rawUrl)) {
      if (rawTitle && !body.includes(rawTitle)) body = `${rawTitle} — ${body}`;
    } else if (rawTitle && (!body || body === rawTitle)) {
      body = `[${rawTitle}](${rawUrl})`;
    } else if (body) {
      body = `${body} — [${rawTitle || rawUrl}](${rawUrl})`;
    } else {
      body = rawTitle ? `[${rawTitle}](${rawUrl})` : rawUrl;
    }
  } else if (!body && rawTitle) {
    body = rawTitle;
  }

  if (!body) return '';
  if (input.timestamp === false) return body;
  const prefix = timePrefix(input.now);
  const lines = body.split(/\r?\n/);
  // keep bullet / task prefix intact when prepending timestamp
  const first = lines[0];
  const taskMatch = /^(\s*(?:[-*+]\s+)?\[.\]\s+)(.*)$/.exec(first);
  if (taskMatch) lines[0] = `${taskMatch[1]}${prefix} ${taskMatch[2]}`;
  else if (/^\s*[-*+]\s+/.test(first)) lines[0] = first.replace(/^(\s*[-*+]\s+)/, `$1${prefix} `);
  else lines[0] = `${prefix} ${first}`;
  return lines.join('\n');
}

export interface CaptureResult {
  pageId: string;
  pageTitle: string;
  blockId?: string;
  createdPage?: boolean;
}

/** Resolve a target (structured or string from API/Shortcuts) and append the captured content. */
export function applyCapture(
  ws: Workspace,
  input: { text?: string; title?: string; url?: string; target?: CaptureTarget | string; timestamp?: boolean; now?: Date },
): CaptureResult {
  const now = input.now ?? new Date();
  const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const rawTarget = input.target ?? defaultCaptureTarget(ws.store, ws.principal);
  const t = typeof rawTarget === 'string' ? rawTarget.trim() : rawTarget;

  // 1. New page in default collection
  if (t === 'new_page' || t === 'new') {
    const raw = (input.text ?? '').trim();
    const lines = raw ? raw.split(/\r?\n/) : [];
    const pageTitle = (input.title?.trim() || lines.shift()?.replace(/^[-*+#\s]+/, '').trim() || 'Captured note').slice(0, 120);
    const bodyText = formatCaptureText({ text: lines.join('\n'), url: input.url, timestamp: input.timestamp ?? false, now });
    const p = ws.createPage({ title: pageTitle, markdown: bodyText || undefined });
    const firstBlock = ws.store.blocksOfPage(p.id)[0];
    return { pageId: p.id, pageTitle: ws.pageTitle(p), blockId: firstBlock?.id, createdPage: true };
  }

  const formatted = formatCaptureText({ text: input.text, title: input.title, url: input.url, timestamp: input.timestamp ?? true, now });
  if (!formatted) throw new Error('Nothing to capture: provide text, title, or url.');

  // 2. Journal day shortcuts
  let page = null;
  if (t === 'today' || t === '') {
    page = ws.journal(iso(todayDate));
  } else if (t === 'tomorrow') {
    page = ws.journal(iso(addDays(todayDate, 1)));
  } else if (t === 'next_monday') {
    page = ws.journal(nextMondayIso(todayDate));
  } else if (typeof t === 'object') {
    page = ws.store.page(t.pageId);
    if (!isListed(page)) throw new Error('Page unavailable. Choose another destination.');
  } else if (typeof t === 'string') {
    // try exact page id, exact page title, or date string
    page = ws.store.page(t) ?? ws.store.pageByTitle(t) ?? null;
    if (!page) {
      const parsed = parseDate(t, todayDate);
      if (parsed) page = ws.journal(parsed.from);
    }
  }
  if (!page) page = ws.journal(todayIso());

  const md = /^(?:[-*+]|#{1,6})\s/.test(formatted) ? formatted : `- ${formatted.replace(/\n/g, '\n  ')}`;
  const created = ws.insertMarkdown(page.id, md);
  return { pageId: page.id, pageTitle: ws.pageTitle(page), blockId: created[0]?.id };
}

/**
 * The line someone wrote on the homepage becomes the first one in their journal. A page it links to is made
 * too, so the link opens something.
 */
export function keepFirstLine(ws: Workspace, markdown: string) {
  ws.transact(() => {
    const page = ws.journal(todayIso());
    for (const block of ws.insertMarkdown(page.id, markdown, { after: null })) for (const node of parseInline(block.text))
      if (node.t === 'page' && !ws.store.pageByTitle(node.title)) ws.createPage({ title: node.title });
  });
}
