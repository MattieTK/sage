import { useCallback, useEffect, useRef, useState } from 'react';
import { AGENT_FIELDS, AGENTS_COLLECTION, viaMcp, backgroundModelInfo, isAgentChoice } from '../../shared/agents';
import type { Collection, Field, FieldType, Page } from '../../shared/types';
import { parseDate, formatDate, todayIso, iso, addDays, today } from '../../shared/dates';
import { app } from '../client/app';
import { attach, removeUpload, uploads } from '../client/uploads';
import { fileIdOf, fileNameOf } from '../../shared/files';
import { PropFile, PropImage } from './Uploads';
import { useData, useObservable } from '../client/observable';
import { Popover, MenuList, selectable, openMenu, type MenuItem } from './Menu';
import { pluginHost } from '../plugins/host';
import { cx, composing } from './util';
import { Hit, rankPages } from './nameMatch';
import { pageTitle, pageIcon, aside } from './actions';
import { promptDialog, confirmDialog } from './Dialogs';
import { DatePicker } from './DatePicker';
import { normalizeHref } from './LinkEditor';
import { readNumber } from '../../shared/rich';
import { dateClass } from './outliner/tokens';

export const FIELD_ICONS: Record<FieldType, string> = {
  text: 'ti-align-left',
  number: 'ti-hash',
  choice: 'ti-circle-dot',
  datetime: 'ti-calendar',
  user: 'ti-user',
  record: 'ti-file-symlink',
  tag: 'ti-tag',
  url: 'ti-link',
  file: 'ti-paperclip',
  image: 'ti-photo',
  checkbox: 'ti-square-check',
  formula: 'ti-math-function',
};

export const FIELD_LABELS: Record<FieldType, string> = {
  text: 'Text',
  number: 'Number',
  choice: 'Choice',
  datetime: 'Date & Time',
  user: 'User',
  record: 'Page Link',
  tag: 'Tag',
  url: 'URL',
  file: 'File',
  image: 'Image',
  checkbox: 'Checkbox',
  formula: 'Formula',
};

const vals = (v: unknown): unknown[] => (v === undefined || v === null || v === '' ? [] : Array.isArray(v) ? v : [v]);

export function formatNumber(f: Field, n: number) {
  if (f.numberFormat === 'currency') return n.toLocaleString(undefined, { style: 'currency', currency: 'USD' });
  if (f.numberFormat === 'percent') return n + '%';
  return n.toLocaleString();
}

/** a page whose choice properties say it is finished (Done, Complete, Shipped, Closed…) */
export function pageIsDone(page: Page): boolean {
  const c = app.store.collection(page.collectionId);
  return !!c?.fields.some((f) => f.type === 'choice' && /^(done|complete|completed|shipped|closed|finished|archived)$/i.test(f.choices?.find((ch) => ch.id === page.props?.[f.id])?.label ?? ''));
}

/** read-only rendering of a property value */
export function PropValue({ field: f, page, compact }: { field: Field; page: Page; compact?: boolean }) {
  const c = app.store.collection(page.collectionId);
  const raw = f.type === 'formula' && c ? pluginHost.formula(c, f.label, f.formula, page) : page.props?.[f.id];
  const ref = useRef<HTMLSpanElement>(null);
  const renderer = c ? pluginHost.renderers.get(c.id)?.get(f.label.toLowerCase()) : undefined;
  useEffect(() => {
    if (renderer && ref.current) {
      ref.current.innerHTML = '';
      try {
        renderer({ record: pluginHost.record(page.id)!, value: raw, el: ref.current });
      } catch (e) {
        ref.current.textContent = String(e);
      }
    }
  });
  if (renderer) return <span ref={ref} />;
  const list = vals(raw);
  if (!list.length) return compact ? null : <span className="empty">Empty</span>;
  switch (f.type) {
    case 'choice':
      return (
        <>
          {list.map((id) => {
            const ch = f.choices?.find((x) => x.id === id);
            return (
              <span key={String(id)} className="chip colored" style={{ ['--c' as string]: ch?.color ?? 'var(--bg-3)' } as React.CSSProperties}>
                {ch?.label ?? String(id)}
              </span>
            );
          })}
        </>
      );
    case 'user':
      return (
        <>
          {list.map((id) => {
            const m = app.members().find((x) => x.id === id);
            return (
              <span key={String(id)} className="chip">
                <i aria-hidden="true" className="ti ti-user" />
                {m?.name ?? String(id)}
              </span>
            );
          })}
        </>
      );
    case 'record':
      return (
        <>
          {list.map((id) => {
            // a page in the trash keeps its title, looks quieter, and still opens (with its Restore banner)
            const raw = app.store.pages.get(String(id));
            const p = raw?.collectionId ? raw : undefined;
            const trashed = !!p && !!app.store.trashOf(p);
            return (
              <span
                key={String(id)}
                className={cx('chip link', trashed && 'trashed', !trashed && !!p?.archivedAt && 'archived')}
                title={!trashed && p?.archivedAt ? 'Archived' : undefined}
                data-preview={p ? 'page:' + p.id : undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  if (p) app.openPage(p.id, { aside: aside(e) });
                }}
              >
                <i aria-hidden="true" className={'ti ' + (p ? pageIcon(p) : 'ti-file-off')} />
                {p ? pageTitle(p) : 'Missing page'}
              </span>
            );
          })}
        </>
      );
    case 'datetime':
      return (
        <>
          {list.map((v) => {
            const s = String(v);
            const d = s.slice(0, 10);
            const overdue = d < todayIso() && !pageIsDone(page);
            return (
              <span key={s} className={cx(dateClass(d), overdue && /due|deadline/i.test(f.label) && 'overdue')}>
                {formatDate(d, { weekday: false })}
                {s.length > 10 ? ' ' + s.slice(11, 16) : ''}
              </span>
            );
          })}
        </>
      );
    case 'tag':
      return (
        <>
          {list.map((t) => (
            <span key={String(t)} className="chip">
              #{String(t)}
            </span>
          ))}
        </>
      );
    case 'url':
      return (
        <>
          {list.map((u) => {
            const raw = String(u);
            return (
              <a key={raw} className="ext-link" href={normalizeHref(raw)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                {raw.replace(/^https?:\/\/(www\.)?/, '').slice(0, 48)}
              </a>
            );
          })}
        </>
      );
    case 'checkbox':
      return <i aria-hidden="true" className={'ti ' + (raw ? 'ti-square-check-filled' : 'ti-square')} style={{ color: raw ? 'var(--accent)' : 'var(--fg-3)' }} />;
    case 'number':
      return <span>{list.map((n) => formatNumber(f, Number(n))).join(', ')}</span>;
    case 'image':
      return (
        <>
          {list.map((u) => (
            <PropImage key={String(u)} url={String(u)} compact={compact} />
          ))}
        </>
      );
    case 'file':
      return (
        <>
          {list.map((u) => (
            <PropFile key={String(u)} url={String(u)} />
          ))}
        </>
      );
    case 'formula':
      return <span className="muted">{typeof raw === 'number' ? raw.toLocaleString() : String(raw)}</span>;
    default:
      return <span>{list.map(String).join(', ')}</span>;
  }
}

/** Properties typed as text. The property table and table cells edit them in place; elsewhere they get an input in a popover. */
export const typedAsText = (f: Field) => f.type === 'text' || f.type === 'url' || f.type === 'number' || f.type === 'tag';

/** the text a property typed as text is edited as */
const typedText = (f: Field, page: Page) => vals(page.props?.[f.id]).map(String).join(f.type === 'tag' ? ', ' : '');

/** A number as people type one (18,000 · £1 200.50 · 12%), or null. A comma that isn't between thousands could
    be a decimal point, so 4,5 isn't guessed at. */
export function typedNumber(text: string): number | null {
  const n = Number(text);
  if (text.trim() && Number.isFinite(n)) return n;
  const t = text.trim().replace(/(\d)[\s'’](?=\d{3}(?!\d))/g, '$1');
  return /,(?!\d{3}(?!\d))/.test(t) ? null : readNumber(t);
}

/** save typed text as a property's value (empty clears it; a number that can't be read is said so, and the old one kept) */
function setTyped(f: Field, page: Page, text: string) {
  let v: unknown = text.trim() === '' ? null : text;
  if (f.type === 'tag') v = text.split(/[,\s]+/).filter(Boolean);
  else if (f.type === 'number' && v !== null) {
    v = typedNumber(text);
    if (v === null) return void app.toast({ title: `“${text.trim()}” isn’t a number`, message: `${f.label} wasn’t changed.`, kind: 'error' });
  }
  app.ws.setProp(page.id, f.id, Array.isArray(v) && !v.length ? null : v);
}

/** a checkbox property flips on click; there's nothing to open */
export function toggleCheckbox(f: Field, page: Page) {
  app.ws.setProp(page.id, f.id, !page.props?.[f.id]);
}

/** A property typed as text, edited where its value is shown. Enter or clicking away saves it, Escape cancels.
    With onTab, Tab and Shift+Tab save it and move to the next or previous value (table cells). */
export function PropInput({ field: f, page, onClose, onTab }: { field: Field; page: Page; onClose: () => void; onTab?: (dir: 1 | -1) => void }) {
  const initial = typedText(f, page);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const el = ref.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const text = ref.current?.value ?? initial;
    if (save && text !== initial) setTyped(f, page, text);
    onClose();
  };
  return (
    <input
      ref={ref}
      className="prop-input"
      defaultValue={initial}
      placeholder={f.label}
      spellCheck={f.type === 'text'}
      inputMode={f.type === 'number' ? 'decimal' : f.type === 'url' ? 'url' : undefined}
      onKeyDown={(e) => {
        if (composing(e)) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        } else if (e.key === 'Tab' && onTab) {
          e.preventDefault();
          finish(true);
          onTab(e.shiftKey ? -1 : 1);
        }
      }}
      onBlur={() => finish(true)}
    />
  );
}

/** Run `fn` once the mouse press under way is over, after the click it becomes (or the drag it started). */
function afterPress(fn: () => void) {
  const over = () => {
    document.removeEventListener('mouseup', over, true);
    document.removeEventListener('dragend', over, true);
    setTimeout(fn);
  };
  document.addEventListener('mouseup', over, true);
  document.addEventListener('dragend', over, true);
}

/** editor popover for one property of one page */
export function PropEditor({ field, page: pageAtOpen, anchor, onClose }: { field: Field; page: Page; anchor: DOMRect; onClose: () => void }) {
  const ws = app.ws;
  // The editor stays open while it changes things, so it reads the page and the property from the store as
  // they are now. The objects it was opened with go stale: an option created here wouldn't be listed,
  // and the next one would be added to the old list, dropping it.
  const page = useData(app.store, () => app.store.page(pageAtOpen.id) ?? pageAtOpen, [pageAtOpen.id]);
  const f = useData(app.store, () => app.store.collection(page.collectionId)?.fields.find((x) => x.id === field.id) ?? field, [page.collectionId, field.id]);
  // typed text starts as the current value, so leaving it unchanged saves nothing and emptying it clears it
  const initial = typedAsText(f) ? typedText(f, page) : '';
  const [q, setQ] = useState(initial);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const current = vals(page.props?.[f.id]);
  const agentChoice = isAgentChoice(page.collectionId, f.id);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  const set = (v: unknown) => ws.setProp(page.id, f.id, v);
  const toggleMany = (id: unknown) => {
    if (!f.many) {
      set(current[0] === id && !(agentChoice && f.id === AGENT_FIELDS.via) ? null : id);
      onClose();
      return;
    }
    set(current.includes(id) ? current.filter((x) => x !== id) : [...current, id]);
  };

  if (f.type === 'datetime') {
    const cur = current[0] as string | undefined;
    return <DatePicker anchor={anchor} value={cur} title={f.label} onClose={onClose} onPick={(d) => set(d ? d.date + (d.time ? 'T' + d.time : '') : null)} />;
  }

  let items: (MenuItem & { pick?: () => void })[] = [];
  let freeform = false;
  switch (f.type) {
    case 'choice': {
      const ch = (f.choices ?? []).filter((c) => !q || c.label.toLowerCase().includes(q.toLowerCase()));
      items = ch.map((c) => ({
        id: c.id,
        label: (
          <span className="chip colored" style={{ ['--c' as string]: c.color } as React.CSSProperties}>
            {c.label}
          </span>
        ),
        icon: current.includes(c.id) ? 'ti-check' : '',
        pick: () => toggleMany(c.id),
      }));
      if (!agentChoice && q.trim() && !f.choices?.some((c) => c.label.toLowerCase() === q.trim().toLowerCase()))
        items.push({
          id: 'new',
          label: `Create “${q.trim()}”`,
          icon: 'ti-plus',
          pick: () => {
            toggleMany(ws.addChoice(page.collectionId, f.id, q.trim()).id);
            setQ('');
            setActive(0);
          },
        });
      // Clear is for the empty box: found nothing, Enter must not wipe the value there is
      if (current.length && !q.trim() && !(agentChoice && f.id === AGENT_FIELDS.via)) items.push({ id: 'clear', label: 'Clear', icon: 'ti-x', pick: () => (set(null), onClose()) });
      break;
    }
    case 'user': {
      items = app
        .members()
        .filter((m) => !q || m.name.toLowerCase().includes(q.toLowerCase()))
        .map((m) => ({ id: m.id, label: m.name + (m.isAgent ? ' (agent)' : ''), icon: current.includes(m.id) ? 'ti-check' : 'ti-user', pick: () => toggleMany(m.id) }));
      if (current.length && !q.trim()) items.push({ id: 'clear', label: 'Clear', icon: 'ti-x', pick: () => (set(null), onClose()) });
      break;
    }
    case 'record': {
      const offered = (p: Page) => p.id !== page.id && (!f.filterCollection || p.collectionId === f.filterCollection) && !p.journalDate;
      // nothing typed: the first pages there are; otherwise the ones whose title has every word typed.
      // Archived pages only when nothing else matches (shared/archive.ts).
      const listed = (p: Page) => offered(p) && !p.archivedAt;
      let pages = q.trim() ? rankPages(q, { limit: 12, filter: listed }) : app.store.livePages().filter(listed).slice(0, 12).map((item) => ({ item, match: null }));
      if (!pages.length && q.trim()) pages = rankPages(q, { limit: 12, filter: (p) => offered(p) && !!p.archivedAt });
      const collName = (p: Page) => app.store.collection(p.collectionId)?.name;
      items = pages.map(({ item: p, match }) => ({ id: p.id, label: <Hit text={p.title} match={match} />, icon: current.includes(p.id) ? 'ti-check' : pageIcon(p), sub: p.archivedAt ? `Archived · ${collName(p)}` : collName(p), pick: () => toggleMany(p.id) }));
      const trimmed = q.trim();
      if (trimmed && !app.store.pageByTitle(trimmed))
        items.push({
          id: 'new',
          label: `Create “${trimmed}”`,
          icon: 'ti-plus',
          pick: () => {
            const np = ws.createPage({ title: trimmed, collectionId: f.filterCollection ?? undefined });
            toggleMany(np.id);
            setQ('');
          },
        });
      if (current.length && !q.trim()) items.push({ id: 'clear', label: 'Clear', icon: 'ti-x', pick: () => (set(null), onClose()) });
      break;
    }
    case 'file':
    case 'image': {
      items = [
        {
          id: 'up',
          label: f.many ? 'Upload files…' : current.length ? 'Replace…' : 'Upload…',
          icon: 'ti-upload',
          pick: () => {
            const input = document.createElement('input');
            input.type = 'file';
            input.multiple = !!f.many;
            if (f.type === 'image') input.accept = 'image/*';
            input.onchange = () => attach([...(input.files ?? [])].slice(0, f.many ? undefined : 1), { kind: 'prop', pageId: page.id, fieldId: f.id });
            input.click();
            onClose();
          },
        },
      ];
      // each value is removed on its own; a value still uploading (or failed) stops its upload too
      for (const u of current.map(String)) {
        const id = fileIdOf(u);
        items.push({
          id: 'rm:' + u,
          label: `Remove ${fileNameOf(u)}`,
          icon: 'ti-x',
          pick: () => {
            if (id && uploads.get(id) && uploads.get(id)!.status !== 'done') removeUpload(id);
            else set(f.many ? current.filter((x) => x !== u) : null);
            if (current.length === 1) onClose();
          },
        });
      }
      freeform = true;
      break;
    }
    default:
      freeform = true;
  }

  const hasInput = f.type !== 'file' && f.type !== 'image';
  const sel = selectable(items) as (MenuItem & { pick?: () => void })[];
  const navState = useRef({ sel, active, onClose });
  navState.current = { sel, active, onClose };
  useEffect(() => {
    if (hasInput) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        navState.current.onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((a) => Math.min(navState.current.sel.length - 1, a + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((a) => Math.max(0, a - 1));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        navState.current.sel[navState.current.active]?.pick?.();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [hasInput]);
  const saved = useRef(false);
  const commitText = () => {
    if (!saved.current) setTyped(f, page, q);
    saved.current = true;
    onClose();
  };
  // A typed value has no list to click into, so leaving the input is done, and what was typed is saved. A
  // click outside closes the popover before the input can blur, so the save is made here. It waits until that
  // press is over: saving on the way down can move what's under the pointer (a view sorted by what changed).
  const typed = useRef({ f, page, q, initial });
  typed.current = { f, page, q, initial };
  const clickedAway = useCallback(() => {
    const { f, page, q, initial } = typed.current;
    onClose();
    if (!typedAsText(f) || q === initial || saved.current) return;
    saved.current = true;
    afterPress(() => setTyped(f, page, q));
  }, [onClose]);

  return (
    <Popover x={anchor.left} y={anchor.bottom + 4} anchorBottom={anchor.top} onClose={clickedAway} width={300}>
      {hasInput && (
        <input
          ref={inputRef}
          className="input"
          style={{ marginBottom: 4 }}
          placeholder={freeform ? f.label : f.type === 'choice' && !agentChoice ? 'Search or add an option…' : 'Search…'}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(sel.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (typedAsText(f)) commitText();
              else sel[active]?.pick?.();
            }
          }}
          onBlur={() => {
            // a typed value has no list to click into, so leaving the input (Tab) is done
            if (!typedAsText(f)) return;
            if (q !== initial) commitText();
            else onClose();
          }}
          inputMode={f.type === 'number' ? 'decimal' : undefined}
        />
      )}
      {items.length > 0 && <MenuList items={items} active={active} onActive={setActive} onPick={(it) => (it as { pick?: () => void }).pick?.()} />}
    </Popover>
  );
}

/** the property table at the top of a page */
export function PageProperties({ page, collection: c }: { page: Page; collection: Collection }) {
  const [editing, setEditing] = useState<{ field: Field; rect: DOMRect } | null>(null);
  const [showAll, setShowAll] = useState(false);
  // a property just added here is empty, but it stays in sight, ready to fill in
  const [fresh, setFresh] = useState<string[]>([]);
  const added = (f: Field) => {
    setFresh((ids) => [...ids, page.id + ':' + f.id]);
    if (typedAsText(f)) setEditing({ field: f, rect: new DOMRect() });
  };
  const trashed = useData(app.store, () => !!app.store.trashOf(app.store.pages.get(page.id)), [page.id]);
  const readOnly = useObservable(app.readOnly) || trashed;
  const fields = c.id !== AGENTS_COLLECTION ? c.fields : c.fields.filter(f => {
    if (f.id === AGENT_FIELDS.model) return !viaMcp(page);
    if (f.id === AGENT_FIELDS.reasoning) return !viaMcp(page) && backgroundModelInfo(page.props?.[AGENT_FIELDS.model]).provider === 'openai';
    return true;
  });
  const carried = Object.keys(page.props ?? {}).filter((k) => !c.fields.some((f) => f.id === k));
  const visible = fields.filter((f) => showAll || fresh.includes(page.id + ':' + f.id) || (c.id === AGENTS_COLLECTION && f.id === AGENT_FIELDS.via) || f.type === 'formula' || vals(page.props?.[f.id]).length > 0);
  const hidden = fields.length - visible.length;
  useData(app.store, () => pluginHost.version.get(), []);
  return (
    <div className="props">
      {c.id === AGENTS_COLLECTION && <div className="prop-row">
        <div className="prop-label"><i className="ti ti-users" aria-hidden="true" /> Visibility</div>
        <div className="prop-value static">Workspace <span className="muted small">· {viaMcp(page) ? 'Shared MCP event' : 'Workspace tools only'}</span></div>
      </div>}
      {visible.map((f) => (
        <div className="prop-row" key={f.id}>
          <div className="prop-label" onClick={(e) => !readOnly && openMenu(e, fieldMenu(c, f))}>
            <i aria-hidden="true" className={'ti ' + (f.icon ?? FIELD_ICONS[f.type])} />
            {f.label}
          </div>
          {editing?.field.id === f.id && typedAsText(f) ? (
            <div className="prop-value editing">
              <PropInput field={f} page={page} onClose={() => setEditing(null)} />
            </div>
          ) : (
            <div
              className={cx('prop-value', (f.type === 'formula' || readOnly) && 'static')}
              onClick={(e) => {
                if (f.type === 'formula' || readOnly) return;
                if (f.type === 'checkbox') toggleCheckbox(f, page);
                else setEditing({ field: f, rect: e.currentTarget.getBoundingClientRect() });
              }}
            >
              <PropValue field={f} page={page} />
            </div>
          )}
        </div>
      ))}
      {carried.map((k) => (
        <div className="prop-row" key={k}>
          <div
            className="prop-label"
            title="Carried over from another collection"
            onClick={(e) =>
              !readOnly &&
              openMenu(e, [
                { id: 'add', label: 'Add to collection', icon: 'ti-plus', run: () => app.ws.addField(c.id, { label: k, type: 'text' }) },
                { id: 'clear', label: 'Clear carried-over value', icon: 'ti-x', run: () => app.ws.setProp(page.id, k, null) },
              ])
            }
          >
            <i aria-hidden="true" className="ti ti-arrow-back-up" />
            <em>{k}</em>
          </div>
          <div className="prop-value static">{String(page.props[k])}</div>
        </div>
      ))}
      <div className="row-flex">
        {hidden > 0 && (
          <div className="prop-add" onClick={() => setShowAll(true)}>
            <i aria-hidden="true" className="ti ti-eye" /> {hidden} empty
          </div>
        )}
        {showAll && hidden === 0 && fields.length > 0 && (
          <div className="prop-add" onClick={() => setShowAll(false)}>
            <i aria-hidden="true" className="ti ti-eye-off" /> Hide empty
          </div>
        )}
        {!readOnly && (
          <div className="prop-add" onClick={(e) => openMenu(e, addFieldMenu(c, added))}>
            <i aria-hidden="true" className="ti ti-plus" /> Add property…
          </div>
        )}
      </div>
      {editing && !typedAsText(editing.field) && <PropEditor field={editing.field} page={page} anchor={editing.rect} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function addFieldMenu(c: Collection, after?: (f: Field) => void): MenuItem[] {
  return (Object.keys(FIELD_LABELS) as FieldType[]).map((t) => ({
    id: t,
    label: FIELD_LABELS[t],
    icon: FIELD_ICONS[t],
    run: async () => {
      const label = await promptDialog({ title: `New ${FIELD_LABELS[t]} property`, label: 'Name', value: FIELD_LABELS[t], confirmLabel: 'Add property', validate: (v) => (!v.trim() ? 'Give it a name' : c.fields.some((x) => x.label.toLowerCase() === v.trim().toLowerCase()) ? 'A property with this name exists' : null) });
      if (!label) return;
      let formula: string | undefined;
      if (t === 'formula') formula = (await promptDialog({ title: 'Formula', label: 'A JavaScript expression over the page’s properties', value: 'record.number("Hours") * record.number("Rate")', mono: true, hint: 'record.number("…"), record.text("…"), record.choice("…"), record.date("…"), record.linkedRecords("…").length', confirmLabel: 'Save' })) ?? undefined;
      const f = app.ws.addField(c.id, { label, type: t, formula, many: t === 'tag' });
      after?.(f);
    },
  }));
}

export function fieldMenu(c: Collection, f: Field): MenuItem[] {
  const ws = app.ws;
  const items: MenuItem[] = [
    { id: 'rename', label: 'Rename…', icon: 'ti-pencil', run: async () => { const l = await promptDialog({ title: 'Rename property', value: f.label, confirmLabel: 'Rename' }); if (l?.trim()) ws.updateField(c.id, f.id, { label: l.trim() }); } },
    { id: 'many', label: f.many ? 'Single value' : 'Allow multiple values', icon: 'ti-stack-2', run: () => ws.updateField(c.id, f.id, { many: !f.many }) },
    ...(f.type === 'choice' ? [{ id: 'options', label: 'Edit options…', icon: 'ti-list', run: () => app.ui.update({ modal: { kind: 'collection', props: { collectionId: c.id, tab: 'properties', field: f.id } } }) }] : []),
    ...(f.type === 'formula' ? [{ id: 'formula', label: 'Edit formula…', icon: 'ti-math-function', run: async () => { const x = await promptDialog({ title: `Formula: ${f.label}`, value: f.formula ?? '', mono: true, hint: 'record.number("…"), record.text("…"), record.choice("…"), record.date("…")', confirmLabel: 'Save' }); if (x !== null) ws.updateField(c.id, f.id, { formula: x }); } }] : []),
    ...(f.type === 'record'
      ? [{
          id: 'filter',
          label: 'Limit to collection',
          icon: 'ti-filter',
          submenu: [
            { id: 'all', label: 'All pages', icon: !f.filterCollection ? 'ti-check' : '', run: () => ws.updateField(c.id, f.id, { filterCollection: undefined }) },
            ...app.store.liveCollections().map((x) => ({
              id: x.id,
              label: x.name,
              icon: x.icon ?? 'ti-folder',
              sub: f.filterCollection === x.id ? <i aria-hidden="true" className="ti ti-check" /> : undefined,
              run: () => ws.updateField(c.id, f.id, { filterCollection: x.id }),
            })),
          ],
        }]
      : []),
    {
      id: 'type',
      label: 'Change type',
      icon: 'ti-transform',
      submenu: (Object.keys(FIELD_LABELS) as FieldType[]).map((t) => ({
        id: t,
        label: FIELD_LABELS[t],
        icon: FIELD_ICONS[t],
        sub: f.type === t ? <i aria-hidden="true" className="ti ti-check" /> : undefined,
        run: () => ws.updateField(c.id, f.id, { type: t, choices: t === 'choice' ? (f.choices ?? []) : f.choices }),
      })),
    },
    { id: 's', sep: true },
    { id: 'del', label: 'Delete property', icon: 'ti-trash', danger: true, run: async () => (await confirmDialog({ title: `Delete “${f.label}”?`, message: `It is removed from ${c.name}. Values stay on pages as carried-over properties.`, confirmLabel: 'Delete', danger: true })) && ws.removeField(c.id, f.id) },
  ];
  if (!isAgentChoice(c.id, f.id)) return items;
  const excluded = ['many', 'type', 'options'];
  if (f.id === AGENT_FIELDS.reasoning || f.id === AGENT_FIELDS.via) excluded.push('s', 'del');
  return items.filter(item => !excluded.includes(item.id));
}
