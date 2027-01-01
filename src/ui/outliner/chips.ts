// What clicking a chip does (a link, page link, tag, mention, block reference or date). One definition for the
// line being read (Inline.tsx) and the line being edited (BlockEditor.tsx): the editor draws the same chips, so
// they have to act the same, or a link stops working as soon as its line is open.
import { app } from '../../client/app';
import { pathToRoute } from '../../client/url';
import { openPageByTitle, openJournal, aside, copyText } from '../actions';
import { openDatePicker } from '../DatePicker';
import { openMenu, type MenuItem } from '../Menu';
import { cellMenuAt } from './tableControl';
import { openLinkEditor, type LinkValue } from '../LinkEditor';
import { setBlockDate } from './commands';
import { renameTag } from '../tagRename';
import { dateLabel, mentionLabel } from './tokens';

export type Chip =
  | { t: 'page'; title: string }
  | { t: 'tag'; v: string }
  | { t: 'mention'; v: string }
  | { t: 'ref'; id: string }
  | { t: 'link'; href: string }
  | { t: 'date'; v: string; time: string | null };

interface Click {
  metaKey: boolean;
  ctrlKey: boolean;
  button: number;
  currentTarget: EventTarget | null;
}

/** a path inside the app (such as /settings/data) opens here, like a page link, instead of in a new tab */
export const inAppPath = (href: string) => !href.startsWith('/files/') && /^\/(?!\/)/.test(href);

/** Open what a chip points to. `el` is the chip on screen (a date's picker opens under it); `blockId` is the
    line it's in, without which a date opens its day rather than the picker. */
export function openChip(chip: Chip, e: Click, el: HTMLElement, blockId?: string) {
  switch (chip.t) {
    case 'page':
      return openPageByTitle(chip.title, e);
    case 'tag': {
      const p = app.store.pageByTitle(chip.v);
      if (p) return app.openPage(p.id, { aside: aside(e) });
      return app.navigate({ kind: 'search', q: '#' + chip.v }, { aside: aside(e) });
    }
    case 'mention':
      return app.navigate({ kind: 'search', q: '@' + chip.v }, { aside: aside(e) });
    case 'ref': {
      const b = app.store.block(chip.id);
      if (b) app.openPage(b.pageId, { focus: b.id, aside: aside(e) });
      return;
    }
    case 'link': {
      if (inAppPath(chip.href)) {
        const url = new URL(chip.href, location.origin);
        return app.navigate(pathToRoute(url.pathname, url.search), { aside: aside(e) });
      }
      if (!URL.canParse(chip.href, location.origin)) return;
      const url = new URL(chip.href, location.origin);
      if (['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol)) window.open(url.href, '_blank', 'noopener,noreferrer');
      return;
    }
    case 'date': {
      // a click on a line's date changes it; ⌘-click, middle-click and read-only clicks open the day instead
      if (!blockId || aside(e) || app.readOnly.get()) return openJournal(chip.v, e);
      const token = `@${chip.v}${chip.time ? 'T' + chip.time : ''}`;
      openDatePicker({ anchor: el.getBoundingClientRect(), value: token.slice(1), onPick: (d) => setBlockDate(blockId, token, d) });
    }
  }
}

/** A link to act on from its menu. `change` replaces it with another link, or with its text alone (null);
    without it (a line nobody may edit) the menu only opens and copies. `settle` runs once the menu or the
    editor it opened is done, changed or not (the line being edited takes its caret back). */
export interface LinkTarget extends LinkValue {
  el: HTMLElement;
  change?: (next: LinkValue | null) => void;
  settle?: () => void;
}

/** The right-click menu of a link: open, edit its text and address, copy it, or turn it back into text. */
export function openLinkMenu(e: { clientX: number; clientY: number }, t: LinkTarget) {
  const { el, change, settle } = t;
  const named = t.label !== t.href;
  const items: MenuItem[] = [
    { id: 'open', label: 'Open link', icon: 'ti-external-link', run: () => (openChip({ t: 'link', href: t.href }, { metaKey: false, ctrlKey: false, button: 0, currentTarget: el }, el), settle?.()) },
  ];
  if (change)
    items.push({
      id: 'edit',
      label: 'Edit link…',
      icon: 'ti-pencil',
      run: () =>
        openLinkEditor({
          anchor: el.getBoundingClientRect(),
          label: t.label,
          href: t.href,
          onSave: (v) => (change(v), settle?.()),
          onCancel: settle,
        }),
    });
  items.push({ id: 'copy', label: 'Copy link', icon: 'ti-copy', run: () => (copyText(t.href), app.toast({ title: 'Link copied', ttl: 1500 }), settle?.()) });
  // a bare address can't be unlinked: as text it's a link again
  if (change && named) items.push({ id: 'unlink', label: 'Remove link', icon: 'ti-unlink', run: () => (change(null), settle?.()) });
  openMenu(e, withCell(items, el), { target: el });
}

/** In a table the cell's own menu follows: a cell is often nothing but a link or a person, with no other place to right-click. */
function withCell(items: MenuItem[], el: Element): MenuItem[] {
  const cell = cellMenuAt(el);
  return cell.length ? [...items, { id: 's-cell', sep: true }, ...cell.map((i) => ({ ...i, id: 'cell-' + i.id }))] : items;
}

/** A tag to act on from its menu. `remove` takes it out of the line it's in; without it (the sidebar, or a line
    nobody may edit here) the menu doesn't offer that. `settle` runs once the menu is done, as for a link. */
export interface TagTarget {
  tag: string;
  el: HTMLElement;
  remove?: () => void;
  settle?: () => void;
}

/** The menu of a tag, wherever it shows (a line being read or edited, the sidebar): show the lines it's on,
    rename it everywhere, or take it out of this line. Read-only members only get to look. */
export function openTagMenu(e: { clientX: number; clientY: number }, t: TagTarget) {
  const { tag, el, remove, settle } = t;
  const items: MenuItem[] = [
    { id: 'show', label: `Show lines tagged #${tag}`, icon: 'ti-search', run: () => (app.navigate({ kind: 'search', q: '#' + tag }), settle?.()) },
    { id: 'aside', label: 'Show them in a side panel', icon: 'ti-layout-sidebar-right', run: () => (app.navigate({ kind: 'search', q: '#' + tag }, { aside: true }), settle?.()) },
  ];
  if (!app.readOnly.get()) {
    const rename = (name: string) => () => void renameTag(name).finally(() => settle?.());
    items.push({ id: 'rename', label: 'Rename tag…', icon: 'ti-pencil', run: rename(tag) });
    // a nested tag's parents may be on no line of their own, so this is where they can be renamed (children follow)
    const parts = tag.split('/');
    for (let i = parts.length - 1; i > 0; i--) {
      const parent = parts.slice(0, i).join('/');
      items.push({ id: 'rename:' + parent, label: `Rename #${parent}…`, icon: 'ti-pencil', run: rename(parent) });
    }
    if (remove) items.push({ id: 'remove', label: 'Remove from this line', icon: 'ti-x', run: () => (remove(), settle?.()) });
  }
  openMenu(e, withCell(items, el), { target: el });
}

/** a click that opens a chip in a side panel, for menus (a middle-click carries it already) */
const ASIDE: Click = { metaKey: true, ctrlKey: true, button: 0, currentTarget: null };
const HERE: Click = { metaKey: false, ctrlKey: false, button: 0, currentTarget: null };

/** A chip to act on from its menu: `blockId` is the line it's in, and `editable` whether this person may change
    that line (a date then offers to change). `settle` runs once the menu is done, as for a link. */
export interface ChipTarget {
  chip: Extract<Chip, { t: 'page' | 'date' | 'mention' | 'ref' }>;
  el: HTMLElement;
  blockId?: string;
  editable?: boolean;
  settle?: () => void;
}

/** The right-click menu of a page link, date, mention or block reference: open it here or aside, and what
    else that kind of chip is for. A link and a tag have their own menus (openLinkMenu, openTagMenu). */
export function openChipMenu(e: { clientX: number; clientY: number }, t: ChipTarget) {
  const { chip, el, settle } = t;
  const run = (fn: () => void) => () => (fn(), settle?.());
  const open = (label: string, icon: string): MenuItem[] => [
    { id: 'open', label, icon, run: run(() => openChip(chip, HERE, el)) },
    { id: 'aside', label: 'Open in side panel', icon: 'ti-layout-sidebar-right', run: run(() => openChip(chip, ASIDE, el)) },
  ];
  let items: MenuItem[];
  switch (chip.t) {
    case 'page': {
      // a link to a page in the trash opens that page (openPageByTitle), so it says so rather than offering to make one
      const live = app.store.pageByTitle(chip.title);
      const trashed = !live && app.store.trashedByTitle(chip.title);
      if (!live && !trashed && app.readOnly.get()) return;
      items = open(live ? 'Open page' : trashed ? 'Open page in the trash' : 'Create page', live || !trashed ? 'ti-file' : 'ti-trash');
      break;
    }
    case 'date': {
      items = open(`Open ${dateLabel(chip.v)}`, 'ti-calendar');
      if (t.blockId && t.editable && !app.readOnly.get()) {
        const blockId = t.blockId;
        const token = `@${chip.v}${chip.time ? 'T' + chip.time : ''}`;
        items.push({ id: 'change', label: 'Change date…', icon: 'ti-calendar-event', run: () => openDatePicker({ anchor: el.getBoundingClientRect(), value: token.slice(1), onPick: (d) => (setBlockDate(blockId, token, d), settle?.()) }) });
      }
      break;
    }
    case 'mention': {
      const name = mentionLabel(chip.v) ?? '@' + chip.v;
      items = open(`Show lines mentioning ${name}`, 'ti-at');
      items.push({ id: 'tasks', label: `Show ${name}’s open tasks`, icon: 'ti-checkbox', run: run(() => app.navigate({ kind: 'search', q: `@${chip.v} @todo` })) });
      break;
    }
    case 'ref':
      items = open('Go to the line', 'ti-arrow-right');
      items.push({ id: 'copy', label: 'Copy reference', icon: 'ti-copy', run: run(() => (copyText(`((${chip.id}))`), app.toast({ title: 'Reference copied', ttl: 1500 }))) });
      break;
  }
  openMenu(e, withCell(items, el), { target: el });
}
