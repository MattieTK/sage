import { describe, expect, it } from 'vitest';
import { CaptureDrafts } from '../src/client/captureDrafts';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import {
  applyCapture,
  asCaptureTask,
  defaultCaptureTarget,
  formatCaptureText,
  nextMondayIso,
  setDefaultCaptureTarget,
} from '../shared/capture';

function setup() {
  const store = new Store();
  const ws = new Workspace(store, new HLC('cap'), { id: 'u1', name: 'Ada' }, () => {});
  const notes = ws.createCollection({ name: 'Notes' });
  const inbox = ws.createPage({ collectionId: notes.id, title: 'Inbox' });
  return { store, ws, notes, inbox };
}

describe('Quick Capture', () => {
  const fixedNow = new Date(2026, 11, 9, 9, 5); // Wed Dec 9 2026 09:05

  it('formats timestamps, tasks, and shared links cleanly without duplication', () => {
    expect(formatCaptureText({ text: 'Call dentist', now: fixedNow })).toBe('09:05 Call dentist');
    expect(formatCaptureText({ text: '[ ] Book flights', now: fixedNow })).toBe('[ ] 09:05 Book flights');
    expect(formatCaptureText({ title: 'Sage', url: 'https://sage.tk.gg', now: fixedNow })).toBe('09:05 [Sage](https://sage.tk.gg)');
    expect(formatCaptureText({ text: 'Read https://sage.tk.gg', url: 'https://sage.tk.gg', now: fixedNow })).toBe('09:05 Read https://sage.tk.gg');
    expect(formatCaptureText({ text: 'No time', timestamp: false, now: fixedNow })).toBe('No time');
  });

  it('turns the first line into a task without changing typed statuses, links or later lines', () => {
    const { ws, store, inbox } = setup();
    const target = { pageId: inbox.id };
    const text = asCaptureTask('Check [the map](https://example.org)\nBring a compass');
    expect(text).toBe('[ ] Check [the map](https://example.org)\nBring a compass');
    const added = applyCapture(ws, { text, target, now: fixedNow });
    expect(store.block(added.blockId)).toMatchObject({
      type: 'task', status: 'todo', text: '09:05 Check [the map](https://example.org)\nBring a compass',
    });
    expect(asCaptureTask('- Pack\n- Walk')).toBe('- [ ] Pack\n- Walk');
    for (const typed of ['[ ] Pack', '- [x] Walk', '* [!] Read', '+ [>] Check']) {
      expect(asCaptureTask(typed)).toBe(typed);
    }
    const done = applyCapture(ws, { text: asCaptureTask('- [x] Walk'), target, timestamp: false });
    expect(store.block(done.blockId)).toMatchObject({ type: 'task', status: 'done', text: 'Walk' });
  });

  it('never redirects a selected page to the journal if it disappears', () => {
    const { ws, store, inbox } = setup();
    const target = { pageId: inbox.id };
    ws.trashPage(inbox.id);
    const before = store.version;
    expect(() => applyCapture(ws, { target, text: 'Keep this private' })).toThrow('Choose another destination');
    expect(store.version).toBe(before);
  });

  it('computes next Monday strictly after the given date', () => {
    expect(nextMondayIso(new Date(2026, 11, 9))).toBe('2026-12-14'); // Wed -> next Mon
    expect(nextMondayIso(new Date(2026, 11, 7))).toBe('2026-12-14'); // Mon -> next Mon
    expect(nextMondayIso(new Date(2026, 11, 13))).toBe('2026-12-14'); // Sun -> tomorrow Mon
  });

  it('captures to today, tomorrow, next Monday, an existing page, and a new page', () => {
    const { ws, store, inbox } = setup();

    const rToday = applyCapture(ws, { text: 'Morning thought', target: 'today', now: fixedNow });
    expect(store.page(rToday.pageId)?.journalDate).toBe('2026-12-09');
    expect(ws.pageMarkdown(rToday.pageId)).toContain('09:05 Morning thought');

    const rTomorrow = applyCapture(ws, { text: 'Follow up', target: 'tomorrow', now: fixedNow });
    expect(store.page(rTomorrow.pageId)?.journalDate).toBe('2026-12-10');

    const rMonday = applyCapture(ws, { text: 'Weekly prep', target: 'next_monday', now: fixedNow });
    expect(store.page(rMonday.pageId)?.journalDate).toBe('2026-12-14');

    const rPage = applyCapture(ws, { text: 'Idea for inbox', target: 'Inbox', now: fixedNow });
    expect(rPage.pageId).toBe(inbox.id);
    expect(ws.pageMarkdown(inbox.id)).toContain('09:05 Idea for inbox');

    const rNew = applyCapture(ws, { text: 'Trip Plan\n- Pack passport\n- Check weather', target: 'new_page', now: fixedNow });
    expect(rNew.createdPage).toBe(true);
    expect(store.page(rNew.pageId)?.title).toBe('Trip Plan');
    expect(ws.pageMarkdown(rNew.pageId)).toContain('Pack passport');
  });

  it('persists default capture target per user in workspace settings', () => {
    const { ws, store, inbox } = setup();
    expect(defaultCaptureTarget(store, 'u1')).toBe('today');
    setDefaultCaptureTarget(ws, 'u1', { pageId: inbox.id });
    expect(defaultCaptureTarget(store, 'u1')).toEqual({ pageId: inbox.id });

    // falls back to today if the saved target page is trashed
    ws.trashPage(inbox.id);
    expect(defaultCaptureTarget(store, 'u1')).toBe('today');
  });
});

describe('Quick Capture drafts', () => {
  it('resumes the exact draft in this workspace for this user even if the default changed', () => {
    const drafts = new CaptureDrafts();
    drafts.open('garden', 'ada', 'today');
    const draft = { text: '  Water seeds\n', task: true, timestamp: false, target: { pageId: 'shed' } };
    drafts.edit(draft);
    drafts.close();
    expect(drafts.open('garden', 'ben', 'today').draft.text).toBe('');
    expect(drafts.open('home', 'ada', 'today').draft.text).toBe('');
    expect(new CaptureDrafts().open('garden', 'ada', 'today').draft.text).toBe('');
    const reopened = drafts.open('garden', 'ada', 'tomorrow', { pickTarget: true });
    expect(reopened).toMatchObject({ draft, resumed: true, picking: true });
    drafts.escape();
    expect(drafts.active.get()).toMatchObject({ picking: false, draft });
    drafts.escape();
    expect(drafts.active.get()).toBeNull();
    expect(drafts.open('garden', 'ada', 'today').draft).toEqual(draft);
    drafts.edit({ text: '   ' });
    expect(drafts.open('garden', 'ada', 'tomorrow')).toMatchObject({
      resumed: false, draft: { text: '', target: 'tomorrow', timestamp: true, task: false },
    });
  });

  it('keeps incoming shares separate and removes only the captured or discarded draft', () => {
    const drafts = new CaptureDrafts();
    const open = () => drafts.open('garden', 'ada', 'today');
    open();
    drafts.edit({ text: 'Buy pots', task: true });
    const share = drafts.open('garden', 'ada', 'tomorrow', {
      title: 'Seeds', text: 'Seeds at https://example.org', url: 'https://example.org',
    });
    expect(share).toMatchObject({
      resumed: false, hasOthers: true,
      draft: { text: 'Seeds\nSeeds at https://example.org', target: 'tomorrow', task: false },
    });
    drafts.close('next');
    const resumed = open();
    expect(resumed.draft).toMatchObject({ text: 'Buy pots', task: true, target: 'today' });
    drafts.close('discard');
    expect(open()).toMatchObject({ draft: share.draft, hasOthers: false });
    drafts.close('discard');
    expect(open().resumed).toBe(false);
  });

  it('keeps task and timestamp options out of a new page title and body', () => {
    const { ws } = setup();
    const drafts = new CaptureDrafts();
    drafts.open('garden', 'ada', 'today');
    drafts.edit({ text: 'Basil\nWater daily', target: 'new_page', timestamp: true, task: true });
    const result = drafts.submit(ws);
    expect(result.pageTitle).toBe('Basil');
    expect(ws.store.block(result.blockId)).toMatchObject({ type: 'text', text: 'Water daily' });
  });

  it('retains a failed capture and its unavailable target until it is successfully redirected', () => {
    const { ws, inbox } = setup();
    const drafts = new CaptureDrafts();
    const open = () => drafts.open('garden', 'ada', 'today');
    const first = open();
    const draft = { ...first.draft, text: 'Mint', task: true, timestamp: false, target: { pageId: inbox.id } };
    drafts.edit(draft);
    drafts.close();
    ws.trashPage(inbox.id);
    open();
    expect(() => drafts.submit(ws)).toThrow();
    expect(drafts.active.get()?.draft).toEqual(draft);
    const retry = open();
    expect(retry.draft).toEqual(draft);
    drafts.edit({ target: 'tomorrow' });
    const result = drafts.submit(ws);
    expect(ws.store.block(result.blockId)).toMatchObject({ type: 'task', status: 'todo', text: 'Mint' });
    expect(open().resumed).toBe(false);
  });
});
