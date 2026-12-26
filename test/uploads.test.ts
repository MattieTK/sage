import { describe, expect, it } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { MAX_FILE_BYTES, fileIdOf, fileNameOf, fileUrl, formatBytes, isFileId, previewType, storedName, uploadRefusal } from '../shared/files';
import { UploadError, UploadQueue, type Upload } from '../src/client/uploadQueue';
import { placeFiles } from '../src/client/attachTarget';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(check: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await tick(1);
  }
}

/** a sender the test answers by hand */
function manualSend() {
  const calls: { u: Upload; progress: (n: number) => void; resolve: () => void; reject: (e: unknown) => void; signal: AbortSignal }[] = [];
  const send = (u: Upload, progress: (n: number) => void, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      calls.push({ u, progress, resolve, reject, signal });
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
  return { calls, send };
}

const file = (id: string, size = 1000) => ({ id, name: id + '.png', type: 'image/png', size, url: `/files/ws/${id}/${id}.png` });

describe('the upload queue', () => {
  it('goes queued → uploading → done, reporting progress on the way', async () => {
    const { calls, send } = manualSend();
    const done: string[] = [];
    const q = new UploadQueue({ send, online: () => true, done: (u) => done.push(u.id) });
    q.add(file('a'));
    expect(['queued', 'uploading']).toContain(q.get('a')!.status);
    await until(() => calls.length === 1);
    expect(q.get('a')!.status).toBe('uploading');
    calls[0].progress(400);
    expect(q.get('a')!.loaded).toBe(400);
    calls[0].resolve();
    await until(() => q.get('a')!.status === 'done');
    expect(q.get('a')!.loaded).toBe(1000);
    expect(done).toEqual(['a']);
  });

  it('sends three at a time', async () => {
    const { calls, send } = manualSend();
    const q = new UploadQueue({ send, online: () => true });
    for (const id of ['a', 'b', 'c', 'd', 'e']) q.add(file(id));
    await until(() => calls.length === 3);
    await tick(20);
    expect(calls.length).toBe(3);
    expect(q.all().filter((u) => u.status === 'uploading').length).toBe(3);
    expect(q.get('d')!.status).toBe('queued');
    calls[0].resolve();
    await until(() => calls.length === 4);
    expect(calls[3].u.id).toBe('d');
  });

  it('fails at once when the server refuses, and sends again on Retry', async () => {
    const { calls, send } = manualSend();
    const failed: string[] = [];
    const q = new UploadQueue({ send, online: () => true, failed: (u) => failed.push(u.error!) });
    q.add(file('a'));
    await until(() => calls.length === 1);
    calls[0].reject(new UploadError('Files can be up to 25 MB', false));
    await until(() => q.get('a')!.status === 'failed');
    expect(q.get('a')!.refused).toBe(true);
    expect(failed).toEqual(['Files can be up to 25 MB']);
    await tick(30);
    expect(calls.length).toBe(1); // no retry of its own
    q.retry('a');
    await until(() => calls.length === 2);
    calls[1].resolve();
    await until(() => q.get('a')!.status === 'done');
  });

  it('retries a network failure after a wait that grows, then gives up and waits for Retry', async () => {
    const { calls, send } = manualSend();
    const q = new UploadQueue({ send, online: () => true, baseWait: 10, maxWait: 1000, maxAttempts: 3 });
    q.add(file('a'));
    const at: number[] = [];
    for (let i = 0; i < 3; i++) {
      await until(() => calls.length === i + 1);
      at.push(Date.now());
      calls[i].reject(new UploadError('Couldn’t reach Sage’s server.', true));
      if (i < 2) await until(() => q.get('a')!.retrying === true);
    }
    await until(() => q.get('a')!.status === 'failed');
    expect(q.get('a')!.refused).toBe(false);
    expect(at[2] - at[1]).toBeGreaterThanOrEqual(at[1] - at[0]); // backs off
    q.retry('a');
    await until(() => calls.length === 4);
    calls[3].resolve();
    await until(() => q.get('a')!.status === 'done');
  });

  it('sends nothing offline, and starts when the network is back', async () => {
    const { calls, send } = manualSend();
    let online = false;
    const q = new UploadQueue({ send, online: () => online });
    q.add(file('a'));
    await tick(20);
    expect(calls.length).toBe(0);
    expect(q.get('a')).toMatchObject({ status: 'queued', offline: true });
    online = true;
    q.setOnline(true);
    await until(() => calls.length === 1);
    expect(q.get('a')!.offline).toBe(false);
    calls[0].resolve();
    await until(() => q.get('a')!.status === 'done');
  });

  it('waits again, without spending an attempt, when the network goes mid-send', async () => {
    const { calls, send } = manualSend();
    let online = true;
    const q = new UploadQueue({ send, online: () => online, maxAttempts: 1 });
    q.add(file('a'));
    await until(() => calls.length === 1);
    online = false;
    q.setOnline(false);
    calls[0].reject(new Error('network'));
    await until(() => q.get('a')!.status === 'queued');
    expect(q.get('a')!.offline).toBe(true);
    online = true;
    q.setOnline(true);
    await until(() => calls.length === 2);
    calls[1].resolve();
    await until(() => q.get('a')!.status === 'done');
  });

  it('stops sending a file that was removed', async () => {
    const { calls, send } = manualSend();
    const q = new UploadQueue({ send, online: () => true });
    q.add(file('a'));
    await until(() => calls.length === 1);
    q.remove('a');
    expect(calls[0].signal.aborted).toBe(true);
    expect(q.get('a')).toBeUndefined();
  });
});

describe('the size limit', () => {
  it('refuses a file over 25 MB, naming it and the limit', () => {
    expect(MAX_FILE_BYTES).toBe(25 * 1024 * 1024);
    expect(uploadRefusal({ name: 'big.zip', size: 30_000_000 })).toBe('“big.zip” is 28.6 MB. Files can be up to 25 MB.');
    expect(uploadRefusal({ name: 'ok.zip', size: MAX_FILE_BYTES })).toBeNull();
    expect(formatBytes(840 * 1024)).toBe('840 KB');
  });
});

describe('file URLs the uploader knows in advance', () => {
  it('round-trips the id and name', () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const url = fileUrl('ws_1', id, 'my photo (1).png');
    expect(url).toBe(`/files/ws_1/${id}/my photo _1_.png`);
    expect(fileIdOf(url)).toBe(id);
    expect(fileNameOf(url)).toBe('my photo _1_.png');
    expect(storedName('a/b.png')).toBe('a_b.png');
  });

  it('accepts only a UUID as an id', () => {
    expect(isFileId('0f8fad5b-d9cb-469f-a165-70867728950e')).toBe(true);
    expect(isFileId('../../etc')).toBe(false);
    expect(isFileId('0F8FAD5B-D9CB-469F-A165-70867728950E')).toBe(false);
    expect(fileIdOf('data:image/png;base64,xx')).toBeNull();
    expect(fileIdOf('https://example.com/files/a/b')).toBeNull();
  });
});

describe('attaching files', () => {
  function setup() {
    const store = new Store();
    const ws = new Workspace(store, new HLC('t'), { id: 'u1', name: 'Grace' }, () => {});
    const c = ws.createCollection({ name: 'Notes' });
    const page = ws.createPage({ collectionId: c.id, title: 'P', markdown: '- first\n- second' });
    const [first, second] = store.childrenOf(page.id, null);
    return { store, ws, page, first, second, c };
  }

  it('makes the lines in one undo step; what the upload learns later is no step at all', () => {
    const { store, ws, page, first, second } = setup();
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const url = fileUrl('ws', id, 'shot.png');
    let steps = 0;
    while (ws.canUndo()) ws.undo(), steps++;
    // back to where it was
    while (ws.redo());
    ws.untracked(() => ws.setSetting('upload:' + id, { by: 'u1' }));
    const made = placeFiles(ws, { kind: 'lines', pageId: page.id, parentId: null, after: first.id }, [
      { file: { name: 'shot.png', type: 'image/png' }, url },
      { file: { name: 'notes.pdf', type: 'application/pdf' }, url: '/files/ws/x/notes.pdf' },
    ]);
    // later: the image's size, then the upload finishing
    ws.untracked(() => ws.updateBlock(made[0].id, { w: 640, h: 400 }));
    ws.untracked(() => ws.setSetting('upload:' + id, null));
    expect(store.childrenOf(page.id, null).map((b) => b.type)).toEqual(['text', 'image', 'file', 'text']);
    expect(made[0]).toMatchObject({ url, text: '' });
    expect(made[1]).toMatchObject({ text: 'notes.pdf' });
    expect(store.block(made[0].id)).toMatchObject({ w: 640, h: 400, url });
    expect(store.setting('upload:' + id)).toBeNull();
    ws.undo();
    expect(store.childrenOf(page.id, null).map((b) => b.id)).toEqual([first.id, second.id]);
    // nothing else was a step: the next undo goes back past the page's own history
    let after = 0;
    while (ws.canUndo()) ws.undo(), after++;
    expect(after).toBe(steps);
  });

  it('turns the empty line /image was typed in into the first file', () => {
    const { store, ws, page } = setup();
    const empty = ws.createBlock({ pageId: page.id, parentId: null }, { text: '' });
    placeFiles(ws, { kind: 'lines', pageId: page.id, parentId: null, after: empty.id, replace: empty.id }, [
      { file: { name: 'a.png', type: 'image/png' }, url: '/files/ws/a/a.png' },
      { file: { name: 'b.png', type: 'image/png' }, url: '/files/ws/b/b.png' },
    ]);
    const lines = store.childrenOf(page.id, null);
    expect(lines.slice(-2).map((b) => [b.type, b.url])).toEqual([
      ['image', '/files/ws/a/a.png'],
      ['image', '/files/ws/b/b.png'],
    ]);
    expect(lines[lines.length - 2].id).toBe(empty.id);
  });

  it('appends to a page dropped on outside its lines', () => {
    const { store, ws, page, second } = setup();
    placeFiles(ws, { kind: 'lines', pageId: page.id, parentId: null }, [{ file: { name: 'a.txt', type: 'text/plain' }, url: '/files/ws/a/a.txt' }]);
    const lines = store.childrenOf(page.id, null);
    expect(lines[lines.length - 2].id).toBe(second.id);
    expect(lines[lines.length - 1]).toMatchObject({ type: 'file', text: 'a.txt' });
  });

  it('adds to a many-valued file property and replaces a single one', () => {
    const { store, ws, page, c } = setup();
    const many = ws.addField(c.id, { label: 'Files', type: 'file', many: true });
    const one = ws.addField(c.id, { label: 'Cover', type: 'image' });
    ws.setProp(page.id, many.id, ['/files/ws/x/x.pdf']);
    placeFiles(ws, { kind: 'prop', pageId: page.id, fieldId: many.id }, [
      { file: { name: 'a.pdf', type: 'application/pdf' }, url: '/files/ws/a/a.pdf' },
      { file: { name: 'b.pdf', type: 'application/pdf' }, url: '/files/ws/b/b.pdf' },
    ]);
    placeFiles(ws, { kind: 'prop', pageId: page.id, fieldId: one.id }, [{ file: { name: 'c.png', type: 'image/png' }, url: '/files/ws/c/c.png' }]);
    expect(store.page(page.id)!.props![many.id]).toEqual(['/files/ws/x/x.pdf', '/files/ws/a/a.pdf', '/files/ws/b/b.pdf']);
    expect(store.page(page.id)!.props![one.id]).toBe('/files/ws/c/c.png');
  });
});

describe('the copy shown while a file uploads', () => {
  it('keeps only types that can’t run script, since its address belongs to the app', () => {
    for (const t of ['image/png', 'Image/JPEG; q=1', 'video/mp4', 'audio/mpeg']) expect(previewType(t)).toBe(t.split(';')[0].toLowerCase());
    for (const t of ['text/html', 'TEXT/HTML; charset=utf-8', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', 'application/pdf', 'video/x>html', '', null])
      expect(previewType(t)).toBe('application/octet-stream');
  });
});
