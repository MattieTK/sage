// What a plugin holds in its hands: a page (Thymer's "record"), a line of one ("line item") and a property
// value, each a thin wrapper that reads the store as it is now and writes through the Workspace API, so a
// plugin's edits are attributed, synced and undoable like anyone's. Names follow Thymer's SDK where it has them.
import type { Block, Page, TaskStatus } from '../../shared/types';
import { app } from '../client/app';

/**
 * Thymer's SDK returns promises from many calls that Sage answers at once from the device's copy. This
 * makes a value that works both ways: used directly (`for (const r of getAllRecords())`) and awaited or
 * chained (`await x`, `x.then(…)`), so a plugin written for either reads the same.
 */
export function both<T extends object>(value: T): T & PromiseLike<T> {
  Object.defineProperty(value, 'then', {
    enumerable: false,
    configurable: true,
    // resolved with a plain copy: resolving with the thenable itself would never settle
    value: (ok?: (v: T) => unknown, fail?: (e: unknown) => unknown) => Promise.resolve(Array.isArray(value) ? ([...value] as unknown as T) : ({ ...value } as T)).then(ok, fail),
  });
  return value as T & PromiseLike<T>;
}

export const recordOf = (id: string | null | undefined): PluginRecord | null => {
  const p = id ? app.store.page(id) : undefined;
  return p ? new PluginRecord(p) : null;
};

export const lineOf = (id: string | null | undefined): PluginLineItem | null => {
  const b = id ? app.store.block(id) : undefined;
  return b && !b.deleted ? new PluginLineItem(b) : null;
};

export class PluginLineItem {
  constructor(
    private b: Block,
    public depth = 0,
  ) {}
  /** the line as it is now (a wrapper can outlive the edit that made it stale) */
  private get cur(): Block {
    return app.store.block(this.b.id) ?? this.b;
  }
  get guid() {
    return this.b.id;
  }
  get text() {
    return this.cur.text;
  }
  get type() {
    return this.cur.type;
  }
  get status() {
    return this.cur.status ?? null;
  }
  get level() {
    return this.cur.level ?? null;
  }
  get lang() {
    return this.cur.lang ?? null;
  }
  get url() {
    return this.cur.url ?? null;
  }
  get html() {
    return this.cur.html ?? null;
  }
  get collapsed() {
    return !!this.cur.collapsed;
  }
  get parentGuid() {
    return this.cur.parentId;
  }
  /** Thymer's name for it */
  get parent_guid() {
    return this.cur.parentId;
  }
  get record() {
    return recordOf(this.cur.pageId);
  }
  get children() {
    return app.store.childrenOf(this.cur.pageId, this.b.id).map((c) => new PluginLineItem(c, this.depth + 1));
  }
  getRecord() {
    return recordOf(this.cur.pageId);
  }
  getChildren() {
    return both(this.children);
  }
  getParent() {
    return lineOf(this.cur.parentId) ?? recordOf(this.cur.pageId);
  }
  getTaskStatus() {
    return this.status;
  }
  isTaskCompleted() {
    return this.cur.type === 'task' ? this.cur.status === 'done' : null;
  }
  getHeadingSize() {
    return this.level;
  }
  getHighlightLanguage() {
    return this.lang;
  }
  getCreatedAt() {
    return new Date(this.cur.createdAt);
  }
  getUpdatedAt() {
    return new Date(this.cur.updatedAt);
  }
  setText(t: string) {
    app.ws.updateBlock(this.b.id, { text: t });
    return true;
  }
  setSegments(segs: { type: string; text: unknown }[]) {
    return this.setText(segs.map(segmentText).join(''));
  }
  setTaskStatus(s: TaskStatus | null) {
    app.ws.setTaskStatus(this.b.id, s);
    return true;
  }
  toggleTask() {
    app.ws.toggleTask(this.b.id);
  }
  setCollapsed(v: boolean) {
    app.ws.updateBlock(this.b.id, { collapsed: v });
  }
  remove() {
    app.ws.deleteBlock(this.b.id);
    return true;
  }
  delete() {
    return this.remove();
  }
  appendChildMarkdown(md: string) {
    return app.ws.insertMarkdown(this.cur.pageId, md, { parentId: this.b.id }).map((x) => new PluginLineItem(x));
  }
  /** Replace this artifact line's HTML in place (Thymer SDK parity). Omit title to keep its current name. */
  async updateArtifact(content: { html: string; title?: string }): Promise<boolean> {
    try {
      app.ws.updateArtifact(this.b.id, content);
      return true;
    } catch {
      return false;
    }
  }
}

/** a Thymer segment as Sage's inline markdown */
function segmentText(s: { type: string; text: unknown }): string {
  const t = typeof s.text === 'string' ? s.text : s.text && typeof s.text === 'object' ? String((s.text as { title?: string; link?: string; guid?: string }).title ?? (s.text as { link?: string }).link ?? (s.text as { guid?: string }).guid ?? '') : String(s.text ?? '');
  switch (s.type) {
    case 'bold':
      return `**${t}**`;
    case 'italic':
      return `*${t}*`;
    case 'code':
      return '`' + t + '`';
    case 'hashtag':
      return t.startsWith('#') ? t : '#' + t;
    case 'link':
      return t;
    case 'linkobj': {
      const o = s.text as { link?: string; title?: string };
      return o?.link ? `[${o.title ?? o.link}](${o.link})` : t;
    }
    case 'ref': {
      const o = s.text as { guid?: string };
      const p = o?.guid ? app.store.page(o.guid) : undefined;
      return p ? `[[${p.title}]]` : o?.guid ? `((${o.guid}))` : t;
    }
    case 'mention': {
      const m = app.members().find((x) => x.id === t);
      return m ? '@' + m.handle : t;
    }
    default:
      return t;
  }
}

export class PluginProperty {
  constructor(
    private rec: PluginRecord,
    private label: string,
  ) {}
  private get field() {
    const c = app.store.collection(this.rec.page.collectionId);
    return c ? app.ws.resolveField(c, this.label) : undefined;
  }
  private get raw() {
    const f = this.field;
    return this.rec.page.props?.[f?.id ?? this.label];
  }
  get name() {
    return this.field?.label ?? this.label;
  }
  get guid() {
    return this.field?.id ?? this.label;
  }
  values(): unknown[] {
    const v = this.raw;
    return v === undefined || v === null ? [] : Array.isArray(v) ? v : [v];
  }
  count() {
    return this.values().length;
  }
  isMultiValue() {
    return !!this.field?.many;
  }
  text() {
    const v = this.raw;
    return v === undefined || v === null ? null : String(Array.isArray(v) ? v[0] : v);
  }
  texts() {
    return this.values().map(String);
  }
  number() {
    const v = this.raw;
    const n = Number(Array.isArray(v) ? v[0] : v);
    return v === undefined || v === null || v === '' || Number.isNaN(n) ? null : n;
  }
  numbers() {
    return this.values().map(Number);
  }
  date() {
    const v = this.text();
    return v ? new Date(v) : null;
  }
  choice() {
    return this.text();
  }
  choiceLabel() {
    const f = this.field;
    const v = this.text();
    return f?.choices?.find((c) => c.id === v)?.label ?? v;
  }
  selectedChoices() {
    return this.texts();
  }
  selectedChoiceLabels() {
    const f = this.field;
    return this.texts().map((v) => f?.choices?.find((c) => c.id === v)?.label ?? v);
  }
  choices() {
    return this.field?.choices ?? null;
  }
  linkedRecord() {
    return this.linkedRecords()[0] ?? null;
  }
  linkedRecords() {
    return this.values()
      .map((id) => recordOf(String(id)))
      .filter((x): x is PluginRecord => !!x);
  }
  set(value: unknown) {
    app.ws.setProp(this.rec.guid, this.label, value);
    return true;
  }
  setChoice(label: string | string[]) {
    return this.set(label);
  }
}

export class PluginRecord {
  constructor(private p: Page) {}
  /** the page as it is now */
  get page(): Page {
    return app.store.pages.get(this.p.id) ?? this.p;
  }
  get guid() {
    return this.p.id;
  }
  getName() {
    return app.ws.pageTitle(this.page);
  }
  getIcon() {
    return this.page.icon ?? null;
  }
  getCollection() {
    const c = app.store.collection(this.page.collectionId);
    return c ? { guid: c.id, name: c.name, getGuid: () => c.id, getName: () => c.name } : null;
  }
  getCreatedAt() {
    return new Date(this.page.createdAt);
  }
  getUpdatedAt() {
    return new Date(this.page.updatedAt);
  }
  getJournalDetails() {
    const p = this.page;
    return p.journalDate ? { userGuid: p.journalUser ?? null, date: p.journalDate } : null;
  }
  getSubPageOf() {
    return recordOf(this.page.parentId);
  }
  setSubPageOf(guid: string | null) {
    app.ws.updatePage(this.p.id, { parentId: guid });
    return true;
  }
  prop(label: string) {
    return new PluginProperty(this, label);
  }
  text(label: string) {
    return this.prop(label).text();
  }
  number(label: string) {
    return this.prop(label).number();
  }
  date(label: string) {
    return this.prop(label).date();
  }
  /** the label of the chosen option */
  choice(label: string) {
    return this.prop(label).choiceLabel();
  }
  texts(label: string) {
    return this.prop(label).texts();
  }
  numbers(label: string) {
    return this.prop(label).numbers();
  }
  users(label: string) {
    return this.prop(label)
      .values()
      .map((id) => app.members().find((m) => m.id === id))
      .filter(Boolean);
  }
  linkedRecord(label: string) {
    return this.prop(label).linkedRecord();
  }
  linkedRecords(label: string) {
    return this.prop(label).linkedRecords();
  }
  getProperties() {
    const c = app.store.collection(this.page.collectionId);
    return (c?.fields ?? []).map((f) => ({ name: f.label, type: f.type, value: this.page.props?.[f.id] }));
  }
  getAllProperties() {
    const c = app.store.collection(this.page.collectionId);
    return (c?.fields ?? []).map((f) => new PluginProperty(this, f.label));
  }
  /** every line, depth-first; usable directly or awaited */
  getLineItems() {
    return both(app.store.flatten(this.p.id).map((r) => new PluginLineItem(r.block, r.depth)));
  }
  getBackReferenceRecords() {
    const ids = new Set(app.ws.backlinks(this.p.id).map((b) => b.pageId));
    return both([...ids].map((id) => recordOf(id)).filter((r): r is PluginRecord => !!r));
  }
  /** the page as markdown, without frontmatter (a string; Thymer's resolves to `{ filename, content }`) */
  getAsMarkdown() {
    return app.ws.pageMarkdown(this.p.id, { frontmatter: false });
  }
  appendMarkdown(md: string) {
    return app.ws.insertMarkdown(this.p.id, md).map((b) => new PluginLineItem(b));
  }
  insertFromMarkdown(md: string, parent?: PluginLineItem | null, after?: PluginLineItem | null) {
    app.ws.insertMarkdown(this.p.id, md, { parentId: parent?.guid ?? null, after: after?.guid ?? null });
    return both({ ok: true });
  }
  insertFromPlainText(text: string, parent?: PluginLineItem | null, after?: PluginLineItem | null) {
    return this.insertFromMarkdown(text, parent, after);
  }
  /** Create an HTML artifact line on this page (Thymer SDK parity). */
  async createArtifact(parentItem: PluginLineItem | null, afterItem: PluginLineItem | null, content: { title: string; html: string }): Promise<PluginLineItem | null> {
    try {
      const b = app.ws.createArtifact(
        { pageId: this.p.id, parentId: parentItem?.guid ?? null, ...(afterItem ? { after: afterItem.guid } : afterItem === null ? { after: null } : {}) },
        content,
      );
      return new PluginLineItem(b);
    } catch {
      return null;
    }
  }
  setProperty(label: string, value: unknown) {
    app.ws.setProp(this.p.id, label, value);
  }
  setTitle(t: string) {
    app.ws.renamePage(this.p.id, t);
  }
  trash() {
    app.ws.trashPage(this.p.id);
  }
}
