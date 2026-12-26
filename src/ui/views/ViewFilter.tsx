// A view's filter, as a person builds it: a list of rules (property · condition · value), all of which must hold.
// Rules are stored as the view's query string (shared/filterRules.ts compiles and parses them), so agents, MCP
// and the CLI see an ordinary query. A query that rules can't show (OR, NOT, words, @todo…) keeps the query box
// and is never rewritten. Changes apply as they're made and sync to everyone.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useDebouncer } from '@tanstack/react-pacer';
import type { Collection, View } from '../../../shared/types';
import { DATE_PRESETS, compileRules, needsValue, opLabel, parseRules, ruleComplete, ruleOps, ruleProps, ruleWords, rulesUsable, typedValue, valueLabel, type FilterRule, type RuleProp } from '../../../shared/filterRules';
import { formatDate, parseDate } from '../../../shared/dates';
import { norm } from '../../../shared/pagesearch';
import { app } from '../../client/app';
import { useData, useObservable } from '../../client/observable';
import { isTouch } from '../../client/media';
import { Popover, MenuList, selectable, type MenuItem } from '../Menu';
import { QueryInput } from '../QueryInput';
import { DatePicker } from '../DatePicker';
import { FIELD_ICONS } from '../Properties';
import { pageIcon, pageTitle } from '../actions';
import { cx, composing } from '../util';
import { rankNames } from '../../../shared/jump';
import { Hit } from '../nameMatch';

/** the rules a view's filter stands for, or null when it has to stay a query */
export function viewRules(c: Collection, view: View): FilterRule[] | null {
  return rulesUsable(c, app.store.liveCollections()) ? parseRules(view.query, c) : null;
}

const propIcon = (p: RuleProp) => (p.field ? (p.field.icon ?? FIELD_ICONS[p.field.type]) : p.id === 'title' ? 'ti-letter-case' : 'ti-clock');

// ---------------- the chips under a view's tabs ----------------

/** The applied filter in words: one chip per rule. Clicking a chip opens View options on that rule; × removes it. */
export function FilterChips({ c, view, rules, onEdit }: { c: Collection; view: View; rules: FilterRule[]; onEdit?: (index: number) => void }) {
  const readOnly = useObservable(app.readOnly);
  const members = app.members();
  return (
    <div className="filter-chips">
      {rules.map((r, i) => {
        const w = ruleWords(r, c, members);
        if (!w) return null;
        const words = (
          <>
            {w.prop} <span className="fc-cond">{w.cond}</span>
            {w.value !== undefined && ' ' + w.value}
          </>
        );
        return (
          <span key={i} className="filter-chip">
            {onEdit ? <button className="fc-words" title="Edit this filter" onClick={() => onEdit(i)}>{words}</button> : <span className="fc-words">{words}</span>}
            {onEdit && !readOnly && (
              <button className="fc-x" title="Remove this filter" aria-label={`Remove filter: ${[w.prop, w.cond, w.value].filter(Boolean).join(' ')}`} onClick={() => app.ws.updateView(c.id, view.id, { query: compileRules(rules.filter((_, j) => j !== i), c) || undefined })}>
                <i aria-hidden="true" className="ti ti-x" />
              </button>
            )}
          </span>
        );
      })}
    </div>
  );
}

// ---------------- the Filter section of View options ----------------

export function ViewFilter({ c, view: v, focusRule, onClose }: { c: Collection; view: View; focusRule?: number | null; onClose: () => void }) {
  const readOnly = useObservable(app.readOnly);
  const usable = useData(app.store, () => rulesUsable(c, app.store.liveCollections()), [c]);
  const rules = useMemo(() => (usable ? parseRules(v.query, c) : null), [usable, v.query, c]);
  // Rules when the filter can be shown as rules; the query box when it can't, or when asked for. The choice
  // holds while the popover is open: a query typed in the box doesn't turn into rules under the caret.
  const [mode, setMode] = useState<'rules' | 'query'>(rules ? 'rules' : 'query');
  if (readOnly)
    return (
      <>
        <div className="vo-label">Filter</div>
        {!v.query ? <span className="muted small">No filter</span> : rules ? <FilterChips c={c} view={v} rules={rules} /> : <code className="inline">{v.query}</code>}
      </>
    );
  if (mode === 'rules' && rules) return <RuleRows key={v.id} c={c} view={v} rules={rules} focusRule={focusRule} onQuery={() => setMode('query')} onClose={onClose} />;
  return <QueryBox c={c} view={v} canRules={usable} onRules={() => setMode('rules')} onClose={onClose} />;
}

/** the query language, typed: for filters rules can't show, and for people who'd rather write them */
function QueryBox({ c, view: v, canRules, onRules, onClose }: { c: Collection; view: View; canRules: boolean; onRules: () => void; onClose: () => void }) {
  const upd = (p: Partial<View>) => app.ws.updateView(c.id, v.id, p);
  const [filter, setFilter] = useState(v.query ?? '');
  const applyFilter = (q: string) => upd({ query: q.trim() || undefined });
  // back to rules only while what's typed still reads as rules; anything else stays as written
  const asRules = useMemo(() => canRules && parseRules(filter, c) !== null, [canRules, filter, c]);
  return (
    <>
      <div className="vo-label vo-filter-head">
        Filter
        {asRules && (
          <button
            className="vo-switch"
            onClick={() => {
              if (filter.trim() !== (v.query ?? '')) applyFilter(filter);
              onRules();
            }}
          >
            Edit as rules
          </button>
        )}
      </div>
      <QueryInput
        className="input mono vo-filter"
        placeholder={`e.g. @${c.name}.Status!="Done"`}
        value={filter}
        onChange={setFilter}
        onSubmit={applyFilter}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      />
      <div className="vo-row">
        <span className="muted small">Enter to apply · uses the search query language</span>
        <span className="spacer" />
        {filter !== (v.query ?? '') && <button className="btn small primary" onClick={() => applyFilter(filter)}>Apply</button>}
        {v.query && <button className="btn small" onClick={() => (setFilter(''), applyFilter(''))}>Clear</button>}
      </div>
    </>
  );
}

interface Row {
  id: number;
  rule: FilterRule;
}
let rowSeq = 0;
const newRow = (rule: FilterRule): Row => ({ id: ++rowSeq, rule });
const sameRule = (a: FilterRule, b: FilterRule) => a.prop === b.prop && a.op === b.op && (a.value ?? '') === (b.value ?? '');

/** The rows after the view's query changed (our own write, another device, an undo). Finished rows take the
    query's rules in order; a rule still being made isn't in the query, so it keeps its place. */
function reconcile(rows: Row[], rules: FilterRule[], c: Collection): Row[] {
  const props = ruleProps(c);
  const out: Row[] = [];
  let i = 0;
  for (const row of rows) {
    if (!ruleComplete(row.rule, c, props)) out.push(row);
    else if (i < rules.length) {
      const r = rules[i++];
      out.push(sameRule(r, row.rule) ? row : { id: row.id, rule: r });
    }
  }
  for (; i < rules.length; i++) out.push(newRow(rules[i]));
  return out;
}

function RuleRows({ c, view: v, rules, focusRule, onQuery, onClose }: { c: Collection; view: View; rules: FilterRule[]; focusRule?: number | null; onQuery: () => void; onClose: () => void }) {
  const props = useMemo(() => ruleProps(c), [c]);
  // Rows are what's on screen, including rules that have no value yet. The query is the finished ones.
  const [state, setState] = useState(() => ({ query: v.query, rows: rules.map(newRow) }));
  // a text value is written at a pause in typing; until then the rows are ahead of the query
  const typing = useRef(false);
  let rows = state.rows;
  if (v.query !== state.query) {
    if (!typing.current) rows = reconcile(rows, rules, c);
    setState({ query: v.query, rows });
  }
  const latest = useRef(rows);
  latest.current = rows;
  const [marked, setMarked] = useState(() => (focusRule != null ? rows[focusRule]?.id : undefined));
  // the row whose value should be asked for next: a property was just chosen for it
  const [advance, setAdvance] = useState<{ id: number; n: number } | null>(null);
  const [adding, setAdding] = useState<DOMRect | null>(null);
  const addRef = useRef<HTMLButtonElement>(null);

  const commit = () => {
    typing.current = false;
    // read the collection as it is now: the popover may have been open a while
    const cNow = app.store.collection(c.id);
    const vNow = cNow?.views.find((x) => x.id === v.id);
    if (!cNow || !vNow) return;
    const q = compileRules(latest.current.map((r) => r.rule), cNow);
    // the same rules as the query already holds (a rule without a value was added): leave it as it's written
    const was = parseRules(vNow.query, cNow);
    if (was && compileRules(was, cNow) === q) return;
    app.ws.updateView(cNow.id, vNow.id, { query: q || undefined });
  };
  const debouncer = useDebouncer(commit, { wait: 250, onUnmount: (d) => d.flush() });
  const change = (next: Row[], typed = false) => {
    latest.current = next;
    setState((s) => ({ ...s, rows: next }));
    setMarked(undefined);
    if (typed) {
      typing.current = true;
      debouncer.maybeExecute();
    } else {
      debouncer.cancel();
      commit();
    }
  };
  const setRule = (id: number, rule: FilterRule, typed = false) => change(latest.current.map((r) => (r.id === id ? { ...r, rule } : r)), typed);
  const askValue = (id: number) => setAdvance((a) => ({ id, n: (a?.n ?? 0) + 1 }));

  return (
    <div onKeyDown={(e) => e.key === 'Escape' && onClose()} onMouseDownCapture={() => setMarked(undefined)}>
      <div className="vo-label vo-filter-head">
        Filter
        <button className="vo-switch" onClick={() => (debouncer.flush(), onQuery())}>Edit as query</button>
      </div>
      {rows.length > 0 && (
        <div className="vo-rules">
          {rows.map((row) => (
            <RuleRow
              key={row.id}
              c={c}
              props={props}
              rule={row.rule}
              marked={row.id === marked}
              advance={advance?.id === row.id ? advance.n : 0}
              onChange={(rule, typed) => setRule(row.id, rule, typed)}
              onAskValue={() => askValue(row.id)}
              onFlush={() => debouncer.flush()}
              onRemove={() => {
                change(latest.current.filter((r) => r.id !== row.id));
                addRef.current?.focus();
              }}
            />
          ))}
        </div>
      )}
      <button ref={addRef} className="btn small" onClick={(e) => setAdding(e.currentTarget.getBoundingClientRect())}>
        <i aria-hidden="true" className="ti ti-plus" /> Add filter
      </button>
      {adding && (
        <Picker
          anchor={adding}
          placeholder="Filter by…"
          onClose={() => setAdding(null)}
          items={(q) =>
            props
              .filter((p) => !q || p.label.toLowerCase().includes(q.toLowerCase()))
              .map((p) => ({
                id: p.id,
                label: p.label,
                icon: propIcon(p),
                pick: () => {
                  const row = newRow({ prop: p.id, op: ruleOps(p)[0] });
                  setAdding(null);
                  change([...latest.current, row]);
                  askValue(row.id);
                },
              }))
          }
        />
      )}
    </div>
  );
}

type Menu = { kind: 'prop' | 'op' | 'value' | 'date'; rect: DOMRect; from: HTMLElement };

function RuleRow({ c, props, rule, marked, advance, onChange, onAskValue, onFlush, onRemove }: { c: Collection; props: RuleProp[]; rule: FilterRule; marked: boolean; advance: number; onChange: (rule: FilterRule, typed?: boolean) => void; onAskValue: () => void; onFlush: () => void; onRemove: () => void }) {
  const p = props.find((x) => x.id === rule.prop);
  const [menu, setMenu] = useState<Menu | null>(null);
  const valueRef = useRef<HTMLButtonElement & HTMLInputElement>(null);
  const opRef = useRef<HTMLButtonElement>(null);
  const open = (kind: Menu['kind'], from: HTMLElement) => setMenu({ kind, rect: from.getBoundingClientRect(), from });
  // closing a menu hands the keyboard back to the control it came from
  const close = () => {
    menu?.from.focus();
    setMenu(null);
  };
  const typed = !!p && typedValue(p, rule.op);
  const hasValue = !!p && needsValue(rule.op);

  // opened from a chip: this is the rule that was asked for
  useEffect(() => {
    if (marked) (valueRef.current ?? opRef.current)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // a property was just chosen: go straight on to its value
  useEffect(() => {
    const el = valueRef.current;
    if (!advance || !el) return;
    if (el instanceof HTMLInputElement) el.focus();
    else open('value', el);
  }, [advance]);

  const setProp = (np: RuleProp) => {
    // two properties of one kind share conditions and values (Opened before today → Due date before today);
    // an option or a page of one property means nothing for another
    const keep = p && np.kind === p.kind && !['choice', 'record'].includes(np.kind) && ruleOps(np).includes(rule.op);
    const next: FilterRule = keep ? { ...rule, prop: np.id } : { prop: np.id, op: ruleOps(np)[0] };
    onChange(next);
    if (needsValue(next.op) && !next.value) onAskValue();
  };
  const setOp = (op: FilterRule['op']) => {
    if (!p) return;
    const next: FilterRule = needsValue(op) ? { ...rule, op } : { prop: rule.prop, op };
    onChange(next);
    if (needsValue(op) && !next.value) onAskValue();
  };
  const setValue = (value: string) => {
    onChange({ ...rule, value });
    close();
  };

  const number = p?.kind === 'number';
  const text = rule.value ?? '';
  const notNumber = number && text !== '' && !Number.isFinite(Number(text)) && !/^[-+]?\.?$/.test(text);
  const choice = p?.kind === 'choice' ? p.field?.choices?.find((x) => norm(x.label) === norm(text)) : undefined;

  return (
    <div className={cx('vo-rule', marked && 'marked')}>
      <button className={cx('vo-pick', !p && 'unset')} title={p?.label} aria-haspopup="listbox" onClick={(e) => open('prop', e.currentTarget)}>
        {p ? <i aria-hidden="true" className={'ti ' + propIcon(p)} /> : null}
        <span>{p?.label ?? 'Property…'}</span>
      </button>
      <button ref={opRef} className="vo-pick" disabled={!p} aria-haspopup="listbox" onClick={(e) => open('op', e.currentTarget)}>
        <span>{p ? opLabel(rule.op, p) : '…'}</span>
      </button>
      {!hasValue ? (
        <span />
      ) : typed ? (
        <input
          ref={valueRef}
          className="input vo-rule-input"
          value={text}
          placeholder={number ? 'Number' : 'Text'}
          aria-label={`${p!.label} ${opLabel(rule.op, p!)}`}
          aria-invalid={notNumber || undefined}
          inputMode={number ? 'decimal' : undefined}
          spellCheck={false}
          onChange={(e) => onChange({ ...rule, value: number ? e.target.value.replace(/\s/g, '') : e.target.value }, true)}
          onBlur={onFlush}
          onKeyDown={(e) => e.key === 'Enter' && !composing(e) && onFlush()}
        />
      ) : (
        <button ref={valueRef} className={cx('vo-pick', !text && 'unset')} title={text ? valueLabel(rule, p!, app.members()) : undefined} aria-haspopup="listbox" onClick={(e) => open('value', e.currentTarget)}>
          {choice ? <span className="chip colored" style={{ ['--c' as string]: choice.color ?? 'var(--bg-3)' } as React.CSSProperties}>{choice.label}</span> : <span>{text ? valueLabel(rule, p!, app.members()) : 'Choose…'}</span>}
        </button>
      )}
      <button className="icon-btn" title="Remove filter" aria-label="Remove filter" onClick={onRemove}>
        <i aria-hidden="true" className="ti ti-x" />
      </button>

      {menu?.kind === 'prop' && (
        <Picker
          anchor={menu.rect}
          placeholder="Filter by…"
          onClose={close}
          items={(q) =>
            props
              .filter((x) => !q || x.label.toLowerCase().includes(q.toLowerCase()))
              .map((x) => ({ id: x.id, label: x.label, icon: propIcon(x), current: x.id === rule.prop, sub: x.id === rule.prop ? <i aria-hidden="true" className="ti ti-check" /> : undefined, pick: () => (close(), setProp(x)) }))
          }
        />
      )}
      {menu?.kind === 'op' && p && (
        <Picker
          anchor={menu.rect}
          width={180}
          onClose={close}
          items={() => ruleOps(p).map((op) => ({ id: op, label: opLabel(op, p), ...ticked(op === rule.op, ''), pick: () => (close(), setOp(op)) }))}
        />
      )}
      {menu?.kind === 'value' && p && <ValuePicker c={c} p={p} rule={rule} anchor={menu.rect} onPick={setValue} onCalendar={() => setMenu({ ...menu, kind: 'date' })} onClose={close} />}
      {menu?.kind === 'date' && p && (
        <DatePicker anchor={menu.rect} value={/^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null} title={`${p.label} ${opLabel(rule.op, p)}`} allowClear={false} allowTime={false} onPick={(d) => d && onChange({ ...rule, value: d.date })} onClose={close} />
      )}
    </div>
  );
}

// ---------------- pickers ----------------

type PickItem = MenuItem & { pick: () => void; /** the value the rule has now: ticked, and where the highlight starts */ current?: boolean };
const ticked = (current: boolean, icon: string) => ({ current, icon: current ? 'ti-check' : icon });
/** a list too long to show whole says so under it */
type PickList = { items: PickItem[]; note?: string };

/** how many pages a page-link picker lists before it asks for a search */
const PAGE_LIMIT = 50;

const dayRange = (phrase: string) => {
  const r = parseDate(phrase);
  if (!r) return '';
  const day = (d: string) => formatDate(d, { relative: false });
  return r.from === r.to ? day(r.from) : `${day(r.from)} – ${day(r.to)}`;
};

/** the values a rule can take, read from the store as it is now: options, people, pages, tags in use, dates */
function ValuePicker({ c, p, rule, anchor, onPick, onCalendar, onClose }: { c: Collection; p: RuleProp; rule: FilterRule; anchor: DOMRect; onPick: (value: string) => void; onCalendar: () => void; onClose: () => void }) {
  const f = p.field;
  const current = norm(rule.value ?? '');
  const tick = (value: string, icon: string) => ticked(current !== '' && norm(value) === current, icon);
  const items = (q: string): PickItem[] | PickList => {
    const ql = q.trim().toLowerCase();
    switch (p.kind) {
      case 'choice':
        return (f?.choices ?? [])
          .filter((ch) => !ql || ch.label.toLowerCase().includes(ql))
          .map((ch) => ({ id: ch.id, label: <span className="chip colored" style={{ ['--c' as string]: ch.color ?? 'var(--bg-3)' } as React.CSSProperties}>{ch.label}</span>, ...tick(ch.label, ''), pick: () => onPick(ch.label) }));
      case 'user': {
        // @me is whoever is looking, so one shared view shows each person their own
        const me: PickItem[] = !ql || 'me'.includes(ql) ? [{ id: '@me', label: 'Me', desc: 'whoever is looking', ...ticked(/^@?me$/.test(current), 'ti-user-circle'), pick: () => onPick('@me') }] : [];
        return [...me, ...app.members().filter((m) => !ql || m.name.toLowerCase().includes(ql) || m.handle.toLowerCase().includes(ql)).map((m) => ({ id: m.id, label: m.name + (m.isAgent ? ' (agent)' : ''), ...tick(m.handle, 'ti-user'), pick: () => onPick(m.handle) }))];
      }
      case 'record': {
        // a rule names a page by its title, so pages that share one are one choice
        const seen = new Set<string>();
        const all = app.store
          .livePages()
          .filter((pg) => (!f?.filterCollection || pg.collectionId === f.filterCollection) && !pg.journalDate && pg.title.trim() !== '')
          .filter((pg) => !seen.has(norm(pg.title)) && !!seen.add(norm(pg.title)));
        // nothing typed: A to Z; otherwise the pages whose title has every word typed, best first
        const pages = ql ? rankNames(ql, all, (pg) => pg.title, { limit: Infinity }) : all.sort((a, b) => a.title.localeCompare(b.title)).map((item) => ({ item, match: null }));
        return {
          items: pages.slice(0, PAGE_LIMIT).map(({ item: pg, match }) => ({ id: pg.id, label: <Hit text={pageTitle(pg)} match={match} />, ...tick(pg.title, pageIcon(pg)), sub: f?.filterCollection ? undefined : app.store.collection(pg.collectionId)?.name, pick: () => onPick(pg.title) })),
          note: pages.length > PAGE_LIMIT ? `${PAGE_LIMIT} of ${pages.length} shown · search to find the rest` : undefined,
        };
      }
      case 'tag': {
        const counts = new Map<string, number>();
        for (const pg of app.store.pagesIn(c.id)) {
          const v = f ? pg.props?.[f.id] : undefined;
          for (const t of Array.isArray(v) ? v : v ? [v] : []) counts.set(String(t).replace(/^#/, ''), (counts.get(String(t).replace(/^#/, '')) ?? 0) + 1);
        }
        const typed = ql.replace(/^#/, '').replace(/\s+/g, '');
        const out: PickItem[] = [...counts.entries()]
          .filter(([t]) => !typed || t.toLowerCase().includes(typed))
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([t, n]) => ({ id: t, label: '#' + t, ...tick(t, 'ti-hash'), sub: String(n), pick: () => onPick(t) }));
        // a tag nothing has yet, or a prefix (a trailing / matches every tag under it)
        if (typed && !counts.has(typed)) out.push({ id: '+typed', label: `Use “#${typed}”`, icon: 'ti-plus', pick: () => onPick(typed) });
        return out;
      }
      case 'date': {
        const out: PickItem[] = DATE_PRESETS.filter((d) => !ql || d.includes(ql)).map((d) => ({ id: d, label: d[0].toUpperCase() + d.slice(1), desc: dayRange(d), ...ticked(current.replace(/\s/g, '') === d.replace(/ /g, ''), 'ti-calendar'), pick: () => onPick(d) }));
        // anything else the date parser reads stays as typed, so "in 3 days" keeps moving with today
        if (ql && !DATE_PRESETS.includes(ql) && parseDate(ql)) out.push({ id: '+typed', label: ql, desc: dayRange(ql), icon: 'ti-calendar', pick: () => onPick(ql) });
        out.push({ id: '+sep', sep: true, pick: () => {} }, { id: '+pick', label: 'Pick a day…', icon: 'ti-calendar-event', pick: onCalendar });
        return out;
      }
      default:
        return [];
    }
  };
  const placeholder = { choice: 'Search options…', user: 'Search people…', record: 'Search pages…', tag: 'Search or type a tag…', date: 'Type a date: in 3 days, aug 13…' }[p.kind as string] ?? 'Search…';
  return <Picker anchor={anchor} placeholder={placeholder} items={items} onClose={onClose} />;
}

/** A menu under a control, with an optional search box. Arrow keys and Enter pick; Escape closes it (and only it). */
function Picker({ anchor, items, placeholder, width = 260, onClose }: { anchor: DOMRect; items: (q: string) => PickItem[] | PickList; placeholder?: string; width?: number; onClose: () => void }) {
  const [q, setQ] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const found = items(q);
  const { items: all, note } = Array.isArray(found) ? { items: found, note: undefined } : found;
  const sel = selectable(all) as PickItem[];
  const [active, setActive] = useState(() => Math.max(0, sel.findIndex((it) => it.current)));
  useEffect(() => {
    // on touch the list is the quick path; focusing the search box would cover it with the keyboard
    if (placeholder === undefined || isTouch()) list.current?.focus();
    else input.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const onKey = (e: React.KeyboardEvent) => {
    if (composing(e)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(sel.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      sel[Math.min(active, sel.length - 1)]?.pick();
    } else if (e.key === 'Tab') {
      // the menu is a detour from the row's controls: Tab goes back to them
      e.preventDefault();
      onClose();
    }
  };
  return (
    <Popover x={anchor.left} y={anchor.bottom + 4} anchorBottom={anchor.top} onClose={onClose} width={width} className="vo-picker">
      {placeholder !== undefined && (
        <input
          ref={input}
          className="input"
          placeholder={placeholder}
          value={q}
          spellCheck={false}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKey}
        />
      )}
      <div ref={list} className="vo-picker-list" tabIndex={-1} onKeyDown={placeholder === undefined ? onKey : undefined}>
        {sel.length > 0 ? <MenuList items={all} active={active} onActive={setActive} onPick={(it) => (it as PickItem).pick()} /> : <div className="vo-picker-note">Nothing matches</div>}
        {note && <div className="vo-picker-note">{note}</div>}
      </div>
    </Popover>
  );
}
