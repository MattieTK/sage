import { useEffect, useRef, useState } from 'react';
import type { Choice, Collection, Field, FieldType, SidebarDisplay } from '../../shared/types';
import { AGENT_FIELDS, isAgentChoice } from '../../shared/agents';
import { CHOICE_COLORS } from '../../shared/workspace';
import { app } from '../client/app';
import { useData, useObservable } from '../client/observable';
import { FIELD_ICONS, FIELD_LABELS } from './Properties';
import { IconPicker } from './IconPicker';
import { cx } from './util';
import { layoutPatch, ViewOptions } from './views/ViewOptions';
import { confirmDialog } from './Dialogs';

const COLLECTION_PLUGIN_TEMPLATE = `class Plugin extends CollectionPlugin {
  onLoad() {
    // A computed property (add a Formula property with the same name)
    // this.properties.formula('Total', ({ record }) => (record.number('Hours') ?? 0) * (record.number('Rate') ?? 0));

    // A custom view (add a view of type custom with this name)
    // this.views.register('Timeline', (ctx) => ({
    //   onLoad() { ctx.element.textContent = 'Hello from a custom view'; },
    //   onRefresh({ records }) { ctx.element.textContent = records.length + ' records'; },
    // }));
  }
}
`;

type SettingsTab = 'general' | 'properties' | 'views' | 'code';

const hasFieldOptions = (t: FieldType) => t === 'choice' || t === 'formula' || t === 'record' || t === 'number';

/** `tab` and `field` open it on a tab, with one property's options expanded ("Edit options…" on a page) */
export function CollectionSettings({ collectionId, tab: initialTab, field, onClose }: { collectionId: string; tab?: SettingsTab; field?: string; onClose: () => void }) {
  const c = useData(app.store, () => app.store.collection(collectionId) ?? null, [collectionId]);
  const readOnly = useObservable(app.readOnly);
  const [tab, setTab] = useState<SettingsTab>(initialTab ?? 'general');
  // the Code tab's edits stay in the tab until "Save code"; Escape mustn't throw them away
  const unsavedCode = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('.popover, .modal.dialog')) return;
      if (unsavedCode.current || typingIn(document.activeElement)) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  if (!c) return null;
  return (
    <div className="modal wide" role="dialog" aria-modal="true" aria-label={`${c.name} settings`}>
      <div className="modal-head">
        <i aria-hidden="true" className={'ti ' + (c.icon ?? 'ti-folder')} /> {c.name} — settings
        <span className="spacer" />
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><i aria-hidden="true" className="ti ti-x" /></button>
      </div>
      <div className="tabs" role="tablist">
        {(['general', 'properties', 'views', 'code'] as const).map((t) => (
          <button type="button" role="tab" aria-selected={tab === t} key={t} className={cx('tab', tab === t && 'active')} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
        ))}
      </div>
      <div className="modal-body" style={{ minHeight: 360 }}>
        {tab === 'general' && <General c={c} readOnly={readOnly} />}
        {tab === 'properties' && <Props c={c} field={field} readOnly={readOnly} />}
        {tab === 'views' && <Views c={c} readOnly={readOnly} />}
        {tab === 'code' && <Code c={c} readOnly={readOnly} unsaved={unsavedCode} />}
      </div>
    </div>
  );
}

/** a text box being typed in: a textarea, or a text input whose value isn't the saved one yet (those commit on blur) */
function typingIn(el: Element | null) {
  if (el instanceof HTMLTextAreaElement) return !el.readOnly;
  return el instanceof HTMLInputElement && !el.disabled && el.value !== el.defaultValue;
}

function General({ c, readOnly }: { c: Collection; readOnly: boolean }) {
  const ws = app.ws;
  const [pick, setPick] = useState<DOMRect | null>(null);
  return (
    <div style={{ maxWidth: 520 }}>
      <div className="field">
        <label>Name & icon</label>
        <div className="row-flex">
          <button type="button" className="btn" title="Change icon" disabled={readOnly} onClick={(e) => setPick(e.currentTarget.getBoundingClientRect())}><i aria-hidden="true" className={'ti ' + (c.icon ?? 'ti-folder')} /></button>
          <input
            className="input"
            key={c.name}
            defaultValue={c.name}
            disabled={readOnly}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (!v) e.target.value = c.name;
              else if (v !== c.name) ws.updateCollection(c.id, { name: v });
            }}
          />
        </div>
      </div>
      {pick && !readOnly && <IconPicker anchor={pick} onClose={() => setPick(null)} onPick={(i) => (ws.updateCollection(c.id, { icon: i }), setPick(null))} />}
      <div className="field">
        <label>A page in this collection is called</label>
        <input className="input" defaultValue={c.itemName ?? ''} placeholder="Page" disabled={readOnly} onBlur={(e) => ws.updateCollection(c.id, { itemName: e.target.value || null })} />
      </div>
      <div className="field">
        <label>Description</label>
        <input className="input" defaultValue={c.description ?? ''} disabled={readOnly} onBlur={(e) => ws.updateCollection(c.id, { description: e.target.value || null })} />
      </div>
      <div className="field">
        <label>Sidebar</label>
        <select className="input" disabled={readOnly} value={c.sidebar?.display ?? 'list'} onChange={(e) => ws.updateCollection(c.id, { sidebar: { ...(c.sidebar ?? {}), display: e.target.value as SidebarDisplay } })}>
          <option value="list">List</option>
          <option value="subpages">Sub-pages (tree)</option>
          <option value="modified">By date modified</option>
          <option value="created">By date created</option>
          <option value="none">Don't show pages</option>
          {c.id !== 'agents' && <option value="hidden">Hide completely</option>}
        </select>
      </div>
      <div className="field">
        <label className="row-flex"><input type="checkbox" disabled={readOnly} checked={!!c.docMode} onChange={(e) => ws.updateCollection(c.id, { docMode: e.target.checked })} style={{ width: 'auto' }} /> New pages start in document mode (no bullets)</label>
      </div>
      <div className="field">
        <label>{c.kind === 'journal' ? 'Upcoming query (leave empty for the default)' : 'Related: a live query shown on every page ($currentpage, $currentcollection)'}</label>
        <input className="input" style={{ fontFamily: 'var(--mono)', fontSize: 13 }} defaultValue={c.related ?? ''} placeholder="@task @linkto=$currentpage" disabled={readOnly} onBlur={(e) => ws.updateCollection(c.id, { related: e.target.value || null })} />
      </div>
    </div>
  );
}

function Props({ c, field, readOnly }: { c: Collection; field?: string; readOnly: boolean }) {
  const ws = app.ws;
  const [open, setOpen] = useState<string | null>(field ?? null);
  return (
    <div>
      <div className="card-list">
        {c.fields.map((f) => (
          <div key={f.id} style={{ display: 'block' }}>
            <div className="row-flex">
              <i aria-hidden="true" className={'ti ' + (f.icon ?? FIELD_ICONS[f.type])} />
              <input
                className="input"
                style={{ maxWidth: 220 }}
                key={f.label}
                defaultValue={f.label}
                disabled={readOnly}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (!v) e.target.value = f.label;
                  else if (v !== f.label) ws.updateField(c.id, f.id, { label: v });
                }}
              />
              <select
                className="input"
                style={{ width: 150 }}
                disabled={readOnly || isAgentChoice(c.id, f.id)}
                value={f.type}
                onChange={(e) => {
                  const next = e.target.value as FieldType;
                  if (open === f.id && !hasFieldOptions(next)) setOpen(null);
                  ws.updateField(c.id, f.id, { type: next, choices: next === 'choice' ? (f.choices ?? []) : f.choices });
                }}
              >
                {(Object.keys(FIELD_LABELS) as FieldType[]).map((t) => (
                  <option key={t} value={t}>{FIELD_LABELS[t]}</option>
                ))}
              </select>
              <label className="row-flex small"><input type="checkbox" style={{ width: 'auto' }} disabled={readOnly || isAgentChoice(c.id, f.id)} checked={!!f.many} onChange={(e) => ws.updateField(c.id, f.id, { many: e.target.checked })} /> multiple</label>
              <span className="spacer" />
              {hasFieldOptions(f.type) && <button type="button" className="btn small" onClick={() => setOpen(open === f.id ? null : f.id)}>Options</button>}
              {!readOnly && !(isAgentChoice(c.id, f.id) && (f.id === AGENT_FIELDS.reasoning || f.id === AGENT_FIELDS.via)) && <button type="button" className="icon-btn" title="Delete" aria-label={`Delete ${f.label}`} onClick={async () => (await confirmDialog({ title: `Delete “${f.label}”?`, message: 'Values stay on pages as carried-over properties.', confirmLabel: 'Delete', danger: true })) && ws.removeField(c.id, f.id)}><i aria-hidden="true" className="ti ti-trash" /></button>}
            </div>
            {open === f.id && hasFieldOptions(f.type) && <FieldOptions c={c} f={f} readOnly={readOnly} />}
          </div>
        ))}
      </div>
      {!readOnly && <button type="button" className="btn" style={{ marginTop: 10 }} onClick={() => ws.addField(c.id, { label: 'New property', type: 'text' })}><i aria-hidden="true" className="ti ti-plus" /> Add property</button>}
    </div>
  );
}

function FieldOptions({ c, f, readOnly }: { c: Collection; f: Field; readOnly: boolean }) {
  const ws = app.ws;
  if (f.type === 'formula')
    return (
      <div className="field" style={{ marginTop: 8 }}>
        <label>Formula expression — e.g. record.number("Hours") * record.number("Rate")</label>
        <input className="input" style={{ fontFamily: 'var(--mono)', fontSize: 13 }} defaultValue={f.formula ?? ''} disabled={readOnly} onBlur={(e) => ws.updateField(c.id, f.id, { formula: e.target.value })} />
      </div>
    );
  if (f.type === 'number')
    return (
      <div className="field" style={{ marginTop: 8 }}>
        <label>Format</label>
        <select className="input" style={{ width: 200 }} disabled={readOnly} value={f.numberFormat ?? 'plain'} onChange={(e) => ws.updateField(c.id, f.id, { numberFormat: e.target.value as Field['numberFormat'] })}>
          <option value="plain">Plain</option>
          <option value="currency">Currency</option>
          <option value="percent">Percent</option>
        </select>
      </div>
    );
  if (f.type === 'record')
    return (
      <div className="field" style={{ marginTop: 8 }}>
        <label>Only link pages from</label>
        <select className="input" style={{ width: 240 }} disabled={readOnly} value={f.filterCollection ?? ''} onChange={(e) => ws.updateField(c.id, f.id, { filterCollection: e.target.value || undefined })}>
          <option value="">Any collection</option>
          {app.store.liveCollections().map((x) => (
            <option key={x.id} value={x.id}>{x.name}</option>
          ))}
        </select>
      </div>
    );
  if (f.type !== 'choice') return null;
  if (isAgentChoice(c.id, f.id)) return <p className="muted small">Sage maintains the agent options. OpenAI requires a server key.</p>;
  const choices = f.choices ?? [];
  const set = (next: Choice[]) => ws.updateField(c.id, f.id, { choices: next });
  return (
    <div style={{ marginTop: 8, paddingLeft: 24 }}>
      {choices.map((ch, i) => (
        <div key={ch.id} className="row-flex" style={{ marginBottom: 4 }}>
          <input type="color" disabled={readOnly} value={toHex(ch.color)} onChange={(e) => set(choices.map((x) => (x.id === ch.id ? { ...x, color: e.target.value } : x)))} style={{ width: 28, height: 24, border: 'none', background: 'none' }} />
          <input
            className="input"
            style={{ maxWidth: 220 }}
            key={ch.label}
            defaultValue={ch.label}
            disabled={readOnly}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (!v) e.target.value = ch.label;
              else if (v !== ch.label) set(choices.map((x) => (x.id === ch.id ? { ...x, label: v } : x)));
            }}
          />
          {!readOnly && <button type="button" className="icon-btn" title="Move up" aria-label={`Move ${ch.label} up`} disabled={i === 0} onClick={() => { const n = [...choices]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; set(n); }}><i aria-hidden="true" className="ti ti-arrow-up" /></button>}
          {!readOnly && <button type="button" className="icon-btn" title="Remove option" aria-label={`Remove ${ch.label}`} onClick={() => set(choices.filter((x) => x.id !== ch.id))}><i aria-hidden="true" className="ti ti-x" /></button>}
        </div>
      ))}
      {!readOnly && <button type="button" className="btn small" onClick={() => set([...choices, { id: 'opt' + Date.now().toString(36), label: 'Option ' + (choices.length + 1), color: CHOICE_COLORS[choices.length % CHOICE_COLORS.length] }])}><i aria-hidden="true" className="ti ti-plus" /> Add option</button>}
    </div>
  );
}

const toHex = (c?: string) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : '#e9e9e7');

function Views({ c, readOnly }: { c: Collection; readOnly: boolean }) {
  const ws = app.ws;
  const [opts, setOpts] = useState<{ id: string; rect: DOMRect } | null>(null);
  const optView = opts && c.views.find((x) => x.id === opts.id);
  return (
    <div>
      <div className="card-list">
        {c.views.map((v) => (
          <div key={v.id}>
            <input
              className="input"
              style={{ maxWidth: 200 }}
              key={v.label}
              defaultValue={v.label}
              disabled={readOnly}
              onBlur={(e) => {
                const val = e.target.value.trim();
                if (!val) e.target.value = v.label;
                else if (val !== v.label) ws.updateView(c.id, v.id, { label: val });
              }}
            />
            <select
              className="input"
              style={{ width: 130 }}
              disabled={readOnly}
              value={v.type}
              onChange={(e) => ws.updateView(c.id, v.id, layoutPatch(c, v, e.target.value as typeof v.type))}
            >
              {['list', 'table', 'board', 'gallery', 'calendar', 'custom'].map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
            <input className="input" style={{ fontFamily: 'var(--mono)', fontSize: 12.5 }} placeholder="Filter query" defaultValue={v.query ?? ''} disabled={readOnly} onBlur={(e) => ws.updateView(c.id, v.id, { query: e.target.value || undefined })} />
            <button type="button" className="btn small" onClick={(e) => setOpts({ id: v.id, rect: e.currentTarget.getBoundingClientRect() })}>Options…</button>
            {!readOnly && (
              <button
                type="button"
                className="icon-btn"
                title="Delete view"
                aria-label={`Delete ${v.label}`}
                disabled={c.views.length <= 1}
                onClick={async () => (await confirmDialog({ title: `Delete view “${v.label}”?`, message: 'The pages in this collection are not affected.', confirmLabel: 'Delete', danger: true })) && ws.removeView(c.id, v.id)}
              >
                <i aria-hidden="true" className="ti ti-trash" />
              </button>
            )}
          </div>
        ))}
      </div>
      {!readOnly && <button type="button" className="btn" style={{ marginTop: 10 }} onClick={() => ws.addView(c.id, { type: 'table' })}><i aria-hidden="true" className="ti ti-plus" /> Add view</button>}
      {opts && optView && <ViewOptions c={c} view={optView} anchor={opts.rect} onClose={() => setOpts(null)} />}
      {c.kind === 'dynamic' && <p className="muted small">Dynamic collections show pages from other collections. Use “Options…” to pick source collections and a filter per view.</p>}
    </div>
  );
}

function Code({ c, readOnly, unsaved }: { c: Collection; readOnly: boolean; unsaved: { current: boolean } }) {
  const [code, setCode] = useState(c.code ?? COLLECTION_PLUGIN_TEMPLATE);
  const [css, setCss] = useState(c.css ?? '');
  const dirty = code !== (c.code ?? COLLECTION_PLUGIN_TEMPLATE) || css !== (c.css ?? '');
  useEffect(() => {
    unsaved.current = dirty;
    return () => void (unsaved.current = false);
  }, [dirty, unsaved]);
  return (
    <div>
      <p className="muted small">Collection plugin: formulas, custom property rendering and custom views. Review changes in Settings → Plugins to run them. See Settings → Plugins → SDK docs.</p>
      <textarea className="input code" value={code} readOnly={readOnly} onChange={(e) => setCode(e.target.value)} spellCheck={false} />
      <div className="field" style={{ marginTop: 8 }}>
        <label>CSS</label>
        <textarea className="input code" style={{ minHeight: 80 }} value={css} readOnly={readOnly} onChange={(e) => setCss(e.target.value)} spellCheck={false} />
      </div>
      {!readOnly && <button type="button" className="btn primary" onClick={() => (app.ws.updateCollection(c.id, { code, css }), app.toast({ title: 'Saved. Review changes in Settings → Plugins.', ttl: 1500 }))}>Save code</button>}
    </div>
  );
}
