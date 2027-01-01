// Settings → Data → Import from another app: pick a Thymer export, a Logseq graph or an Obsidian
// vault (a ZIP or a folder), preview what will come across, import, and show what couldn't be mapped.
import { useRef, useState, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { app } from '../client/app';
import { useObservable } from '../client/observable';
import { track } from '../client/analytics';
import { isChunkLoadError } from './Boundary';
import { cx } from './util';
import type { ExportEntry, ImportPlan, ImportReport, ImportSource, ImportSummary, IssueGroup } from '../../shared/import';
import { SOURCES } from '../../shared/import/sources';

// the importers are most of the code here, and only needed once files are picked (fetched while idle, Panel.tsx)
const importers = () =>
  import('../../shared/import').catch((e) => {
    if (!isChunkLoadError(e)) throw e;
    throw new Error(navigator.onLine ? 'Sage was updated since this tab opened. Reload it to import.' : 'Importing hasn’t been downloaded to this device yet. Try again once you’re online.');
  });

type Picked = { kind: 'zip'; file: File } | { kind: 'folder'; files: File[] };

const ABOUT: Record<ImportSource, ReactNode> = {
  thymer: (
    <>
      In Thymer, open <b>Settings → Export → Markdown Export</b>, download the ZIP and choose it here (a Markdown Mirror folder works too). Collections with their properties and views, pages, every page’s outline, tasks and
      their flags, links, journal days and attachments come across.
    </>
  ),
  logseq: (
    <>
      Choose your graph’s folder (the one with <b>pages</b> and <b>journals</b> in it), or a ZIP of it. Pages with their properties, every outline, tasks with their markers, scheduled and deadline dates and logged time, block
      references and embeds, namespaces, aliases, simple queries, journal days and assets come across.
    </>
  ),
  obsidian: (
    <>
      Choose your vault’s folder, or a ZIP of it. Each top-level folder becomes a collection and its notes pages, outlined under their headings, with their frontmatter as properties. Daily notes become journal days, and links,
      embeds, block references, tags, tasks, callouts and attachments come across.
    </>
  ),
};

const WHAT: Record<ImportSource, string> = { thymer: 'export', logseq: 'graph', obsidian: 'vault' };

/** files a folder pick can leave out: app and system state, backups, version control */
const skipped = (path: string) => {
  if (/(^|\/)\.obsidian\/(?:daily-notes\.json|plugins\/periodic-notes\/data\.json)$/.test(path)) return false;
  return /(^|\/)(?:\.[^/]*|node_modules|__MACOSX)\//.test(path) || /(^|\/)\.DS_Store$/.test(path) || /(^|\/)logseq\/(?:bak|version-files)\//.test(path);
};

export function AppImport() {
  const [source, setSource] = useState<ImportSource>('thymer');
  const [plan, setPlan] = useState<(ImportPlan & { picked: string; groups: IssueGroup[] }) | null>(null);
  const [report, setReport] = useState<(ImportReport & { groups: IssueGroup[] }) | null>(null);
  const [progress, setProgress] = useState<{ phase: string; done: number; total: number } | null>(null);
  const readOnly = useObservable(app.readOnly);
  const zipInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  const preview = useMutation({
    mutationFn: async (p: Picked) => {
      let name: string;
      let input: Uint8Array | ExportEntry[];
      if (p.kind === 'zip') {
        name = p.file.name;
        input = new Uint8Array(await p.file.arrayBuffer());
      } else {
        const list = p.files.filter((f) => !skipped(f.webkitRelativePath || f.name));
        if (!list.length) throw new Error('That folder has no importable files.');
        name = list[0].webkitRelativePath.split('/')[0] || 'folder';
        input = await Promise.all(list.map(async (f) => ({ path: f.webkitRelativePath || f.name, data: new Uint8Array(await f.arrayBuffer()), modified: f.lastModified || undefined })));
      }
      const { planImport, groupIssues } = await importers();
      const plan = await planImport(app.ws, input, source);
      return { ...plan, picked: name, groups: groupIssues(plan.issues) };
    },
    onMutate: () => (setPlan(null), setReport(null), run.reset()),
    onSuccess: (p) => {
      // the files said which app they came from
      setSource(p.source);
      setPlan(p);
    },
  });
  const run = useMutation({
    mutationFn: async (p: ImportPlan) => {
      const { applyImport, groupIssues } = await importers();
      const r = await applyImport(app.ws, p, {
        uploadFile: async (f) => (await app.uploadFile(new File([f.data as BlobPart], f.name, { type: f.type }))).url,
        onProgress: setProgress,
      });
      // local writes are persisted on a short debounce: make sure the whole import is on disk (and queued
      // for sync) before saying it's done, so closing the tab right away loses nothing
      setProgress({ phase: 'Saving', done: 0, total: 0 });
      await app.flush();
      return { ...r, groups: groupIssues(r.issues) };
    },
    onSuccess: (r, p) => {
      track('app.import', { name: p.source, outcome: 'ok' });
      setReport(r);
      setPlan(null);
      app.toast({ title: changed(r) ? `${SOURCES[p.source].name} import finished` : 'Already up to date', message: reportLine(r), kind: 'success' });
    },
    onError: (_e, p) => track('app.import', { name: p.source, outcome: 'error' }),
    onSettled: () => setProgress(null),
  });

  const pickZip = (files: FileList | null) => {
    const file = files?.[0];
    if (file) preview.mutate({ kind: 'zip', file });
  };
  const pickFolder = (files: FileList | null) => {
    const list = [...(files ?? [])];
    if (list.length) preview.mutate({ kind: 'folder', files: list });
  };

  const busy = preview.isPending || run.isPending;
  const choosing = !plan && !run.isPending;
  return (
    <div className="app-import">
      <h3>Import from another app</h3>
      {choosing && (
        <div className="seg" role="tablist" aria-label="App to import from">
          {(Object.keys(SOURCES) as ImportSource[]).map((s) => (
            <button key={s} type="button" role="tab" aria-selected={source === s} className={cx(source === s && 'on')} disabled={busy} onClick={() => (setSource(s), preview.reset(), run.reset(), setReport(null))}>
              {SOURCES[s].name}
            </button>
          ))}
        </div>
      )}
      {choosing && (
        <p className="muted">
          {ABOUT[source]} Importing a newer {WHAT[source]} later updates what was imported and never duplicates it.
        </p>
      )}
      {readOnly ? (
        <p className="muted small">You have read-only access to this workspace.</p>
      ) : (
        choosing && (
          <div className="row-flex">
            <button type="button" className="btn" disabled={busy} onClick={() => zipInput.current?.click()}>
              <i aria-hidden="true" className="ti ti-file-zip" /> {preview.isPending ? 'Reading…' : source === 'thymer' ? 'Choose Thymer export…' : 'Choose ZIP…'}
            </button>
            <input ref={zipInput} type="file" accept=".zip,application/zip" hidden tabIndex={-1} disabled={busy} onChange={(e) => (pickZip(e.target.files), (e.target.value = ''))} />
            <button type="button" className="btn ghost" disabled={busy} onClick={() => folderInput.current?.click()}>
              <i aria-hidden="true" className="ti ti-folder" /> {source === 'thymer' ? 'Markdown Mirror folder…' : `Choose ${WHAT[source]} folder…`}
            </button>
            <input ref={folderInput} type="file" hidden tabIndex={-1} disabled={busy} {...{ webkitdirectory: '', directory: '' }} onChange={(e) => (pickFolder(e.target.files), (e.target.value = ''))} />
          </div>
        )
      )}
      {preview.error && <p className="import-error">{(preview.error as Error).message}</p>}

      {plan && !run.isPending && (
        <div className="card-list import-card">
          <div>
            <i aria-hidden="true" className={cx('ti', SOURCES[plan.source].icon)} />
            <span style={{ flex: 1 }}>
              <b>{plan.workspace}</b> <span className="muted small">
                {SOURCES[plan.source].name} {WHAT[plan.source]}
                {plan.picked !== plan.workspace && ` · ${plan.picked}`}
              </span>
            </span>
          </div>
          <Stats s={plan.summary} />
          <Issues groups={plan.groups} heading="Before you import" />
          <div>
            <span className="muted small" style={{ flex: 1 }}>
              Nothing is written until you import.
            </span>
            <button type="button" className="btn ghost" onClick={() => (setPlan(null), run.reset())}>
              Cancel
            </button>
            <button className="btn primary" onClick={() => run.mutate(plan)}>
              Import
            </button>
          </div>
        </div>
      )}

      {run.isPending && (
        <div className="card-list import-card">
          <div>
            <i aria-hidden="true" className="ti ti-loader-2 spin" />
            <span style={{ flex: 1 }}>
              Importing from {SOURCES[run.variables!.source].name}{' '}
              <span className="muted small">{progress ? progress.phase + (progress.total ? ` ${progress.done.toLocaleString()} / ${progress.total.toLocaleString()}` : '…') : 'Starting…'}</span>
            </span>
          </div>
          <div>
            <div className="import-bar">
              <span style={{ width: progress?.total ? `${Math.round((100 * progress.done) / progress.total)}%` : '0%' }} />
            </div>
          </div>
        </div>
      )}
      {run.error && <p className="import-error">Import stopped: {(run.error as Error).message}</p>}

      {report && (
        <div className="card-list import-card">
          <div>
            <i aria-hidden="true" className="ti ti-circle-check" style={{ color: 'var(--accent)' }} />
            <span style={{ flex: 1 }}>
              <b>{changed(report) ? 'Imported' : 'Already up to date'}</b> <span className="muted small">{reportLine(report)}</span>
            </span>
            <button className="btn ghost small" onClick={() => setReport(null)}>
              Done
            </button>
          </div>
          <Issues groups={report.groups} heading="What didn’t map exactly" />
        </div>
      )}
    </div>
  );
}

function Stats({ s }: { s: ImportSummary }) {
  const items: [number, string][] = [
    [s.collections, 'collections'],
    [s.pages, 'pages'],
    [s.journalPages, 'journal days'],
    [s.lines, 'lines'],
    [s.tasks, 'tasks'],
    [s.links, 'links'],
    [s.files, 'attachments'],
  ];
  return (
    <div className="import-stats">
      {items.map(([n, label]) => (
        <span key={label}>
          <b>{n.toLocaleString()}</b>
          <span className="muted small">{label}</span>
        </span>
      ))}
    </div>
  );
}

function Issues({ groups, heading }: { groups: IssueGroup[]; heading: string }) {
  if (!groups.length)
    return (
      <div className="muted small">
        <i aria-hidden="true" className="ti ti-check" /> Everything maps onto Sage.
      </div>
    );
  return (
    <div className="import-issues">
      <div className="muted small">{heading}</div>
      {groups.map((g) => (
        <details key={g.code}>
          <summary>
            <i aria-hidden="true" className={cx('ti', g.level === 'warn' ? 'ti-alert-triangle warn' : 'ti-info-circle muted')} />
            <span className="title">{g.title}</span>
            <span className="chip">{g.count.toLocaleString()}</span>
          </summary>
          <ul>
            {g.examples.map((e, i) => (
              <li key={i}>
                {e.message}
                {e.where && <span className="muted small"> · {e.where}</span>}
              </li>
            ))}
            {g.count > g.examples.length && <li className="muted small">and {(g.count - g.examples.length).toLocaleString()} more</li>}
          </ul>
        </details>
      ))}
    </div>
  );
}

const count = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`;

const changed = (r: ImportReport) => r.collections.created + r.collections.updated + r.pages.created + r.pages.updated + r.blocks.created + r.blocks.updated + r.blocks.removed + r.files.uploaded > 0;

function reportLine(r: ImportReport): string {
  const parts = [
    r.collections.created && count(r.collections.created, 'collection') + ' created',
    r.collections.updated && count(r.collections.updated, 'collection') + ' updated',
    r.pages.created && count(r.pages.created, 'page') + ' created',
    r.pages.updated && count(r.pages.updated, 'page') + ' updated',
    r.pages.unchanged && count(r.pages.unchanged, 'page') + ' unchanged',
    r.blocks.created + r.blocks.updated && count(r.blocks.created + r.blocks.updated, 'line') + ' written',
    r.blocks.removed && count(r.blocks.removed, 'line') + ' removed',
    r.files.uploaded && count(r.files.uploaded, 'attachment') + ' uploaded',
    r.files.reused && count(r.files.reused, 'attachment') + ' already uploaded',
  ];
  return parts.filter(Boolean).join(' · ');
}
