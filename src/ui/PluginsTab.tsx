// Settings → Plugins: what's installed, what each one adds and whether it's running, its settings (drawn
// from what the plugin declares), its code and its log. Code this person didn't write waits here for them to
// read it before it runs on this device, and safe mode turns every plugin off for the tab.
import { useEffect, useId, useMemo, useState } from 'react';
import type { Plugin } from '../../shared/types';
import { PLUGIN_SDK_DOCS } from '../../shared/sdk-docs';
import { HELLO_PLUGIN } from '../../shared/seed';
import { app } from '../client/app';
import { useData, useObservable } from '../client/observable';
import { WORKSPACE_CSS, codeHash, pluginHost, workspaceCss, type PluginInfo, type PluginState } from '../plugins/host';
import { asPlugin, findPlugin } from '../plugins/install';
import { deviceBagChanged, setSettingValue, settingValue, type SettingDef } from '../plugins/settings';
import { STARTERS } from '../plugins/starters';
import { Chevron, Collapse } from './Disclosure';
import { confirmDialog, promptDialog } from './Dialogs';
import { openMenu } from './Menu';
import { pickPage } from './PagePicker';
import { pageTitle } from './actions';
import { cx, composing } from './util';

const STATE: Record<PluginState | 'off', { label: string; tone: 'ok' | 'quiet' | 'warn' | 'bad' }> = {
  running: { label: 'Running', tone: 'ok' },
  off: { label: 'Off', tone: 'quiet' },
  review: { label: 'Needs your review', tone: 'warn' },
  skipped: { label: 'Left off', tone: 'warn' },
  safe: { label: 'Off in safe mode', tone: 'quiet' },
  error: { label: 'Couldn’t start', tone: 'bad' },
};

const whoName = (id?: string) => (id ? (app.members().find((m) => m.id === id)?.name ?? (id.startsWith('agent') ? 'an agent' : 'someone else')) : 'someone else');

export function PluginsTab() {
  const plugins = useData(app.store, () => [...app.store.plugins.values()].filter((p) => !p.deleted), []);
  const collections = useData(app.store, () => app.store.liveCollections().filter((c) => c.code?.trim() || c.css?.trim()), []);
  const css = useData(app.store, workspaceCss, []);
  const cssState = STATE[useObservable(pluginHost.info, (i) => i[WORKSPACE_CSS]?.state) ?? 'running'];
  const info = useObservable(pluginHost.info);
  const safe = useObservable(pluginHost.safe);
  const readOnly = useObservable(app.readOnly);
  // what each plugin adds is read from the host's registries, which change as plugins load
  useObservable(pluginHost.version);
  useObservable(pluginHost.ui);
  const [open, setOpen] = useState<string | null>(null);
  const [showDocs, setShowDocs] = useState(false);

  const add = (name: string, code: string, icon?: string) => {
    // made switched off: it starts when it's been read and saved
    const p = app.ws.savePlugin({ name, code, icon, enabled: false });
    setOpen(p.id);
  };
  const install = async () => {
    const url = await promptDialog({ title: 'Install a plugin', label: 'A GitHub repository or folder, a thymer-plugin.json, or a plugin.json next to plugin.js', placeholder: 'https://github.com/author/plugin', confirmLabel: 'Look', mono: true });
    if (!url) return;
    try {
      const found = await findPlugin(url);
      if (found.type === 'collection') {
        app.toast({ title: `“${found.name}” is a collection plugin`, message: 'Its code goes in a collection: Collection settings → Code.', ttl: 8000 });
        return;
      }
      const ok = await confirmDialog({
        title: `Install “${found.name}”?`,
        message: `${found.author ? `By ${found.author}. ` : ''}${found.version ? `Version ${found.version}. ` : ''}A plugin runs with your access to this workspace, for everyone in it. It’s installed switched off, so you can read its code first.`,
        confirmLabel: 'Install',
      });
      if (!ok) return;
      const p = app.ws.savePlugin({ ...asPlugin(found), enabled: false });
      setOpen(p.id);
      app.toast({ title: `Installed “${found.name}”, switched off`, message: 'Read the code, then switch it on.', ttl: 6000 });
    } catch (e) {
      app.toast({ title: 'Couldn’t install that', message: (e as Error).message, kind: 'error', ttl: 8000 });
    }
  };

  return (
    <div className="plugins-tab">
      {safe && (
        <div className="related-box row-flex plug-banner" role="status">
          <i aria-hidden="true" className="ti ti-shield-check" />
          <span className="grow">
            <b>Safe mode.</b> Plugins and custom CSS are off in this tab, so one that misbehaves can be fixed or switched off.
          </span>
          <button className="btn small" onClick={() => pluginHost.setSafeMode(false)}>Turn them back on</button>
        </div>
      )}
      <div className="row-flex plug-actions">
        {!readOnly && (
          <>
            <button
              className="btn primary"
              onClick={(e) =>
                openMenu(e.currentTarget.getBoundingClientRect(), [
                  { id: 'h', head: true, label: 'Start from' },
                  ...STARTERS.map((s) => ({ id: s.id, label: s.name, icon: s.icon, desc: s.description, run: () => add(s.name, s.code, s.icon) })),
                  { id: 'example', label: 'The tour', icon: 'ti-sparkles', desc: 'A command, a status item, a macro and an agent tool.', run: () => add('Daily review', HELLO_PLUGIN, 'ti-sparkles') },
                ])
              }
            >
              <i aria-hidden="true" className="ti ti-plus" /> New plugin
            </button>
            <button className="btn" onClick={() => void install()}>
              <i aria-hidden="true" className="ti ti-download" /> Install from an address
            </button>
          </>
        )}
        <button className="btn ghost" aria-expanded={showDocs} onClick={() => setShowDocs(!showDocs)}>
          <i aria-hidden="true" className="ti ti-book" /> SDK reference
        </button>
        <span className="spacer" />
        {!safe && (plugins.some((p) => p.enabled) || collections.length > 0 || css.trim()) && (
          <button className="btn ghost" title="Turn plugins and custom CSS off in this tab" onClick={() => pluginHost.setSafeMode(true)}>
            <i aria-hidden="true" className="ti ti-shield" /> Safe mode
          </button>
        )}
      </div>
      <Collapse open={showDocs}>
        <pre className="snippet plug-docs">{PLUGIN_SDK_DOCS}</pre>
      </Collapse>

      <div className="plug-list">
        {plugins.map((p) => (
          <PluginRow key={p.id} plugin={p} info={info['plugin:' + p.id]} open={open === p.id} onToggle={() => setOpen(open === p.id ? null : p.id)} readOnly={readOnly} />
        ))}
        {!plugins.length && (
          <div className="plug-empty muted">
            No plugins yet. A plugin is a small piece of JavaScript that adds commands, menu entries, views, deck themes or tools for the agent.{!readOnly && ' Start one with New plugin, or ask the agent to write one.'}
          </div>
        )}
      </div>

      {collections.length > 0 && (
        <>
          <div className="plug-section">Collections with code</div>
          <div className="plug-list">
            {collections.map((c) => {
              const owner = 'coll:' + c.id;
              const st = STATE[info[owner]?.state ?? 'running'];
              return (
                <div key={c.id} className="plug">
                  <div className="plug-head">
                    <button className="plug-toggle bare-btn" onClick={() => app.ui.update({ modal: { kind: 'collection', props: { collectionId: c.id, tab: 'code' } } })}>
                      <span className="plug-icon"><i aria-hidden="true" className={'ti ' + (c.icon ?? 'ti-folder')} /></span>
                      <span className="plug-name">
                        <b>{c.name}</b>
                        <small>{info[owner]?.error ?? (info[owner]?.state === 'review' ? `Changed by ${whoName(c.updatedBy)}. Open it to read the code.` : 'Formulas, property renderers and views for this collection.')}</small>
                      </span>
                      <span className={cx('plug-state', st.tone)}>{st.label}</span>
                    </button>
                  </div>
                  {info[owner]?.state === 'review' && (
                    <div className="plug-body">
                      <Review owner={owner} code={c.code ?? ''} css={c.css ?? ''} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
      {css.trim() && (
        <>
          <div className="plug-section">Custom CSS</div>
          <div className="plug-list">
            <div className="plug">
              <div className="plug-head">
                <button className="plug-toggle bare-btn" onClick={() => app.navigate({ kind: 'settings', tab: 'appearance' })}>
                  <span className="plug-icon"><i aria-hidden="true" className="ti ti-palette" /></span>
                  <span className="plug-name">
                    <b>This workspace’s CSS</b>
                    <small>Styles the app for everyone who has approved it. Edit it in Settings → Appearance.</small>
                  </span>
                  <span className={cx('plug-state', cssState.tone)}>{cssState === STATE.running ? 'On' : cssState.label}</span>
                </button>
              </div>
              {cssState === STATE.review && <div className="plug-body"><Review owner={WORKSPACE_CSS} code="" css={css} /></div>}
            </div>
          </div>
        </>
      )}
      <p className="muted small plug-foot">
        Plugins have your access to Sage. Each version needs your approval on this device. To start without any, add <code className="inline">?safe_mode=yes</code> to the address.
      </p>
    </div>
  );
}

/** CSS that pulls in more CSS, which its author can change after it's been read (line ends and escapes read as CSS does: `@\\69mport` is one too) */
const importsCss = (css: string) =>
  /@import/i.test(css.replace(/\r\n?|\f/g, '\n').replace(/\\(?:([0-9a-f]{1,6})[ \t\n]?|([^\n]))/gi, (_, hex, c) => (hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : c)));

export function Review({ owner, code, css }: { owner: string; code: string; css: string }) {
  const hash = codeHash(code, css);
  const styles = owner === WORKSPACE_CSS;
  return (
    <details key={hash} className="related-box">
      <summary>{styles ? 'Review the saved CSS before using it on this device' : 'Review the saved code before running it on this device'}</summary>
      <p>{styles ? 'CSS can hide or disguise any part of Sage and send some of what’s on screen elsewhere. Only use CSS you trust.' : 'Plugins can read and change your workspaces and send data elsewhere. Only run code you trust.'}</p>
      {importsCss(css) && <p><b>It loads more CSS from another address</b> (<code className="inline">@import</code>). What’s there isn’t shown here, and can change later without asking you again.</p>}
      {code && <pre className="snippet">{code}</pre>}
      {css && <pre className="snippet">{css}</pre>}
      <button className="btn small primary" onClick={() => pluginHost.trust(owner, hash)}>{styles ? 'Use on this device' : 'Run on this device'}</button>
    </details>
  );
}

function PluginRow({ plugin: p, info, open, onToggle, readOnly }: { plugin: Plugin; info?: PluginInfo; open: boolean; onToggle: () => void; readOnly: boolean }) {
  const owner = 'plugin:' + p.id;
  const id = useId();
  const state: PluginState | 'off' = p.enabled ? (info?.state ?? 'running') : 'off';
  const st = STATE[state];
  const adds = open ? pluginHost.contributions(owner) : [];
  const errors = info?.log.filter((l) => l.level !== 'info') ?? [];
  return (
    <div className={cx('plug', open && 'open')}>
      <div className="plug-head">
        <button className="plug-toggle bare-btn" aria-expanded={open} aria-controls={id} onClick={onToggle}>
          <span className="plug-icon"><i aria-hidden="true" className={'ti ' + (p.icon ?? 'ti-puzzle')} /></span>
          <span className="plug-name">
            <b>{p.name}</b>
            <small>{state === 'error' || (state === 'running' && info?.error) ? info?.error : p.description || (p.version ? `Version ${p.version}` : ' ')}</small>
          </span>
          <span className={cx('plug-state', info?.error && state === 'running' ? 'bad' : st.tone)}>{info?.error && state === 'running' ? 'Running, with errors' : st.label}</span>
          <Chevron open={open} />
        </button>
        {!readOnly && <input type="checkbox" role="switch" className="switch plug-enable" checked={p.enabled} aria-label={`${p.name}: on for this workspace`} title={p.enabled ? 'On for everyone in this workspace' : 'Off'} onChange={(e) => {
          app.ws.updatePlugin(p.id, { enabled: e.target.checked });
          if (e.target.checked && !open) onToggle();
        }} />}
      </div>
      <Collapse open={open} id={id}>
        <div className="plug-body">
          {state === 'review' && <Review owner={owner} code={p.code} css={p.css ?? ''} />}
          {state === 'skipped' && (
            <div className="related-box row-flex plug-banner" role="status">
              <i aria-hidden="true" className="ti ti-player-pause" />
              <span className="grow">
                <b>Left off on this device.</b> The last time it loaded here, the tab never came back, so it wasn’t loaded again.
              </span>
              <button className="btn small" onClick={() => pluginHost.trust(owner, codeHash(p.code, p.css ?? ''))}>Try again</button>
            </div>
          )}
          {info && info.settings.length > 0 && <SettingsForm owner={owner} defs={info.settings} readOnly={readOnly} />}
          {adds.length > 0 && (
            <div className="plug-block">
              <div className="plug-label">Adds</div>
              <dl className="plug-adds">
                {adds.map((a) => (
                  <div key={a.kind}>
                    <dt>{a.kind}</dt>
                    <dd>{a.names.join(' · ')}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {state === 'running' && !adds.length && !info?.settings.length && <div className="muted small plug-block">It’s running, and hasn’t added anything to the app.</div>}
          <Editor plugin={p} readOnly={readOnly} />
          {errors.length > 0 && (
            <div className="plug-block">
              <div className="plug-label">Log</div>
              <div className="plug-log" role="log">
                {[...(info?.log ?? [])].reverse().slice(0, 20).map((l, i) => (
                  <div key={i} className={l.level}>
                    <time>{new Date(l.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}</time>
                    <span>
                      {l.message}
                      {l.what && <small> in {l.what}</small>}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Collapse>
    </div>
  );
}

// ---------------- a plugin's settings, drawn from what it declares ----------------

const SCOPE_NOTE: Record<SettingDef['scope'], string | null> = { workspace: null, user: 'Just for you', device: 'On this device only' };

function SettingsForm({ owner, defs, readOnly }: { owner: string; defs: SettingDef[]; readOnly: boolean }) {
  // values kept with the workspace change with the store; ones kept on the device say so themselves
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = (e: Event) => (e as CustomEvent).detail === owner && setTick((n) => n + 1);
    deviceBagChanged.addEventListener('change', on);
    return () => deviceBagChanged.removeEventListener('change', on);
  }, [owner]);
  const json = useData(app.store, () => JSON.stringify(defs.map((d) => (d.type === 'heading' ? null : settingValue(owner, d)))), [owner, defs, tick]);
  const values = useMemo(() => JSON.parse(json) as unknown[], [json]);
  return (
    <div className="plug-block">
      <div className="plug-label">Settings</div>
      <div className="plug-settings">
        {defs.map((d, i) =>
          d.type === 'heading' ? (
            <div key={d.key} className="plug-setting-head">{d.label}</div>
          ) : (
            // a workspace setting is everyone's, so someone who can only read can't change it; their own they can
            <SettingRow key={d.key} owner={owner} def={d} value={values[i]} disabled={readOnly && d.scope !== 'device'} />
          ),
        )}
      </div>
    </div>
  );
}

function SettingRow({ owner, def: d, value, disabled }: { owner: string; def: SettingDef; value: unknown; disabled: boolean }) {
  const id = useId();
  const set = (v: unknown) => setSettingValue(owner, d, v);
  // typed values are kept as typed until the field is left, so a half-typed number isn't saved and put back
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? (value === null || value === undefined ? '' : String(value));
  const commit = () => {
    if (draft !== null && draft !== String(value ?? '')) set(draft);
    setDraft(null);
  };
  const field = { id, disabled, 'aria-describedby': d.description ? id + '-d' : undefined };
  const typed = { ...field, className: 'input', value: text, placeholder: d.placeholder, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(e.target.value), onBlur: commit, onKeyDown: (e: React.KeyboardEvent) => e.key === 'Enter' && !composing(e) && d.type !== 'longtext' && (e.target as HTMLElement).blur() };
  let control;
  switch (d.type) {
    case 'toggle':
      control = <input type="checkbox" role="switch" className="switch" {...field} checked={value === true} onChange={(e) => set(e.target.checked)} />;
      break;
    case 'select':
      control = (
        <select {...field} className="input" value={String(value ?? '')} onChange={(e) => set(e.target.value)}>
          {d.options?.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      );
      break;
    case 'collection':
      control = (
        <select {...field} className="input" value={String(value ?? '')} onChange={(e) => set(e.target.value)}>
          <option value="">None</option>
          {app.store.liveCollections().map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      );
      break;
    case 'page': {
      const page = value ? app.store.page(String(value)) : undefined;
      control = (
        <span className="row-flex">
          <button {...field} className="btn small" onClick={async () => { const p = await pickPage({ placeholder: `${d.label}…`, verb: 'choose' }); if (p) set(p.id); }}>
            <i aria-hidden="true" className="ti ti-file" /> {page ? pageTitle(page) : 'Choose a page…'}
          </button>
          {page && !disabled && <button className="btn small ghost" aria-label="Clear" onClick={() => set('')}><i aria-hidden="true" className="ti ti-x" /></button>}
        </span>
      );
      break;
    }
    case 'color':
      control = <input type="color" {...field} className="plug-color" value={/^#[0-9a-f]{6}$/i.test(text) ? text : '#000000'} onChange={(e) => set(e.target.value)} />;
      break;
    case 'number':
      control = <input type="number" inputMode="decimal" min={d.min} max={d.max} step={d.step} {...typed} />;
      break;
    case 'longtext':
      control = <textarea rows={3} {...typed} />;
      break;
    case 'secret':
      // the saved secret stays out of the page, where workspace CSS could read it from the field's value
      control = (
        <span className="row-flex">
          <input type="password" autoComplete="off" spellCheck={false} {...typed} value={draft ?? ''} placeholder={value ? 'Saved · enter a replacement' : d.placeholder} onBlur={() => (draft ? commit() : setDraft(null))} />
          {!!value && !disabled && <button className="btn small ghost" aria-label={`Clear ${d.label}`} onClick={() => set('')}><i aria-hidden="true" className="ti ti-x" /></button>}
        </span>
      );
      break;
    default:
      control = <input type="text" {...typed} />;
  }
  return (
    <div className={cx('plug-setting', (d.type === 'toggle' || d.type === 'color') && 'inline')}>
      <label htmlFor={id}>
        {d.label}
        {SCOPE_NOTE[d.scope] && <span className="plug-scope">{SCOPE_NOTE[d.scope]}</span>}
      </label>
      <div className="plug-control">{control}</div>
      {d.description && <div className="plug-hint" id={id + '-d'}>{d.description}</div>}
    </div>
  );
}

// ---------------- the code ----------------

function Editor({ plugin: p, readOnly }: { plugin: Plugin; readOnly: boolean }) {
  const [code, setCode] = useState(p.code);
  const [css, setCss] = useState(p.css ?? '');
  const [name, setName] = useState(p.name);
  const [tab, setTab] = useState<'code' | 'css'>('code');
  const [checking, setChecking] = useState(false);
  const [base, setBase] = useState({ code: p.code, css: p.css ?? '', name: p.name });
  const dirty = code !== base.code || css !== base.css || name !== base.name;
  // saved somewhere else while nothing was changed here: show what's there now
  useEffect(() => {
    if (p.code === base.code && (p.css ?? '') === base.css && p.name === base.name) return;
    if (!dirty) {
      setCode(p.code);
      setCss(p.css ?? '');
      setName(p.name);
      setBase({ code: p.code, css: p.css ?? '', name: p.name });
    }
  }, [p.code, p.css, p.name]);
  const remoteChanged = p.code !== base.code || (p.css ?? '') !== base.css;
  const differs = p.code !== code || (p.css ?? '') !== css;
  const theirs = dirty && remoteChanged && differs && p.updatedBy && p.updatedBy !== app.me.id ? whoName(p.updatedBy) : null;
  const save = (enable?: boolean) => {
    const nextName = name.trim() || p.name;
    app.ws.updatePlugin(p.id, { code, css, name: nextName, ...(enable ? { enabled: true } : {}) });
    setBase({ code, css, name: nextName });
    app.toast({ title: enable && !p.enabled ? 'Saved and switched on' : p.enabled || enable ? 'Saved. Review changes before running them.' : 'Saved', ttl: 2500 });
  };
  const update = async () => {
    if (!p.source) return;
    setChecking(true);
    try {
      const found = await findPlugin(p.source);
      if ((found.version ?? '') === (p.version ?? '') && found.code === p.code) return void app.toast({ title: `“${p.name}” is up to date`, ttl: 3000 });
      const ok = await confirmDialog({ title: `Update “${p.name}”${found.version ? ` to ${found.version}` : ''}?`, message: 'This replaces its code, including any changes made here, and requires a new review.', confirmLabel: 'Update' });
      if (!ok) return;
      app.ws.updatePlugin(p.id, { ...asPlugin(found), name: p.name });
      setCode(found.code);
      setCss(found.css ?? '');
      setBase({ code: found.code, css: found.css ?? '', name: p.name });
      app.toast({ title: `Updated “${p.name}”`, ttl: 3000 });
    } catch (e) {
      app.toast({ title: 'Couldn’t check for an update', message: (e as Error).message, kind: 'error', ttl: 7000 });
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="plug-block">
      <div className="row-flex plug-editor-bar">
        <input className="input plug-rename" aria-label="Name" value={name} readOnly={readOnly} onChange={(e) => setName(e.target.value)} />
        <div className="seg" role="tablist" aria-label="What to edit">
          <button role="tab" aria-selected={tab === 'code'} className={cx(tab === 'code' && 'on')} onClick={() => setTab('code')}>JavaScript</button>
          <button role="tab" aria-selected={tab === 'css'} className={cx(tab === 'css' && 'on')} onClick={() => setTab('css')}>CSS</button>
        </div>
        <span className="spacer" />
        {p.source && !readOnly && (
          <button className="btn small ghost" disabled={checking} title={p.source} onClick={() => void update()}>
            <i aria-hidden="true" className={'ti ' + (checking ? 'ti-loader-2 spin' : 'ti-refresh')} /> Check for an update
          </button>
        )}
      </div>
      {theirs && <div className="muted small plug-theirs">{theirs} saved a different version while you were editing. Saving replaces theirs.</div>}
      <textarea
        className="input code"
        aria-label={tab === 'code' ? 'Plugin JavaScript' : 'Plugin CSS'}
        value={tab === 'code' ? code : css}
        readOnly={readOnly}
        spellCheck={false}
        onChange={(e) => (tab === 'code' ? setCode(e.target.value) : setCss(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === 'Tab' && !e.shiftKey && !readOnly) {
            e.preventDefault();
            const el = e.currentTarget;
            const s = el.selectionStart;
            const v = el.value.slice(0, s) + '  ' + el.value.slice(el.selectionEnd);
            if (tab === 'code') setCode(v);
            else setCss(v);
            requestAnimationFrame(() => el.setSelectionRange(s + 2, s + 2));
          }
          if ((e.metaKey || e.ctrlKey) && e.key === 's' && !readOnly) {
            e.preventDefault();
            e.stopPropagation(); // this ⌘S saves the plugin; the app's own ⌘S would only say "Saved" again
            save();
          }
        }}
      />
      {!readOnly && (
        <div className="row-flex plug-editor-foot">
          <button className="btn primary" disabled={!dirty && p.enabled} onClick={() => save(true)}>{p.enabled ? 'Save' : 'Save and switch on'}</button>
          {!p.enabled && <button className="btn" disabled={!dirty} onClick={() => save()}>Save</button>}
          {dirty && <button className="btn ghost" onClick={() => (setCode(p.code), setCss(p.css ?? ''), setName(p.name), setBase({ code: p.code, css: p.css ?? '', name: p.name }))}>Revert</button>}
          <span className="spacer" />
          <button
            className="btn danger"
            onClick={async () => (await confirmDialog({ title: `Delete “${p.name}”?`, message: 'The plugin is removed for everyone in this workspace.', confirmLabel: 'Delete', danger: true })) && app.ws.deletePlugin(p.id)}
          >
            Delete
          </button>
        </div>
      )}
      <p className="muted small">Agents can write plugins too: ask the agent “make a plugin that…”. What an agent writes waits for you to read it.</p>
    </div>
  );
}
