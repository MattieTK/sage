import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Chevron, Collapse } from './Disclosure';
import { AgentBar, AgentActivity } from './AgentConsole';
import { Boundary } from './Boundary';
import { isAgentPage } from '../../shared/agents';
import { flagByStatus, type Block, type Page } from '../../shared/types';
import { buildScope } from '../../shared/calc';
import { addDays, fromIso, iso, todayIso, journalTitle } from '../../shared/dates';
import { inPlan, isExample, journalReferences, useToday } from './dayPlan';
import { PlanButton } from './PlanButton';
import { DEFAULT_UPCOMING_QUERY } from '../../shared/query';
import { app } from '../client/app';
import { isTouch } from '../client/media';
import { attach } from '../client/uploads';
import { Banner, usePageDrop } from './Uploads';
import { Illustration, ScenePicker, useBand, type Choice } from './illustrations/Illustration';
import { resolveScene } from '../../shared/illustrations';
import { useData, useObservable } from '../client/observable';
import { Outliner, OutlinerFooter } from './outliner/Outliner';
import { InlineContext, InlineText } from './outliner/Inline';
import { LiveQuery } from './outliner/Embeds';
import { useStableOrder, outlineOrder } from './stableOrder';
import { PageProperties } from './Properties';
import { Relations } from './Relations';
import { openMenu, type MenuItem } from './Menu';
import { autosize, cx, timeAgo, composing } from './util';
import { moveToTrash, restoreCollection, restoreFromTrash, trashedByOf, trashedTime, trasherName } from './trash';
import { openLine, pageTitle, pageIcon, exportPageMarkdown, togglePin, copyText, aside, newPage } from './actions';
import { focusBlock } from './outliner/commands';
import { outlinerKey } from './outliner/zoom';
import { ZoomCrumbs } from './ZoomCrumbs';
import { pageStructureItems } from './structure';
import { crumbLabel } from './outliner/tokens';
import { IconPicker } from './IconPicker';
import { promptDialog } from './Dialogs';
import { openDatePicker } from './DatePicker';
import { PageHistory, openHistory } from './PageHistory';
import { ArchivedBanner, archiveMenuItems } from './archive';
import { isListed } from '../../shared/archive';
import { PageComments } from './comments/Comments';
import { commentOnPage, openPageComments } from './comments/state';
import { presentPageItems } from './present/Host';
import { pluginHost } from '../plugins/host';

export function PageView({ pageId, focus, panelId }: { pageId: string; focus?: string | null; panelId: string }) {
  const page = useData(app.store, () => app.store.page(pageId) ?? app.store.pages.get(pageId) ?? null, [pageId]);
  const collection = useData(app.store, () => (page ? (app.store.collection(page.collectionId) ?? null) : null), [page?.collectionId]);
  useEffect(() => {
    app.presencePage(pageId);
  }, [pageId]);
  if (!page) return <div className="page"><div className="empty-state">This page doesn’t exist (yet). It may still be syncing.</div></div>;
  return <PageBody page={page} focus={focus ?? null} panelId={panelId} collectionName={collection?.name} />;
}

function PageBody({ page, focus, panelId }: { page: Page; focus: string | null; panelId: string; collectionName?: string }) {
  const c = app.store.collection(page.collectionId);
  const key = outlinerKey(panelId, page.id, focus);
  // Every line on the page reads this context, so it changes only when the calculations' text does: typing
  // in any other line leaves it, and the page's other lines, as they were.
  const calcTexts = useData(app.store, () => app.store.blocksOfPage(page.id).flatMap((b) => (b.text?.includes('`') ? [b.text] : [])), [page.id]);
  const scope = useMemo(() => (calcTexts.length ? buildScope(calcTexts) : undefined), [calcTexts]);
  const inline = useMemo(() => ({ depth: 0, calc: scope, pageId: page.id }), [scope, page.id]);
  const focusBlockObj = focus ? app.store.block(focus) : null;
  const isJournal = !!page.journalDate;
  const history = useObservable(app.ui, (u) => u.history?.panelId === panelId && u.history.pageId === page.id && !focus);
  const readOnly = useObservable(app.readOnly);
  // a page in the trash, by itself or with its collection, is read until it's restored
  const trashed = useData(app.store, () => !!app.store.trashOf(app.store.pages.get(page.id)), [page.id]);
  const pageReadOnly = readOnly || trashed;
  const drop = usePageDrop(page.id, focusBlockObj ? focusBlockObj.id : null, pageReadOnly);

  if (history)
    return (
      <InlineContext.Provider value={inline}>
        <div className={cx('page', page.docMode && 'doc')}>
          <PageHistory page={page} panelId={panelId} />
        </div>
      </InlineContext.Provider>
    );
  return (
    <InlineContext.Provider value={inline}>
      <div className={cx('page', page.docMode && 'doc', drop.over && 'file-drop')} {...drop.props}>
        <TrashBanner page={page} />
        <ArchivedBanner page={page} />
        {focusBlockObj ? (
          <ZoomCrumbs page={page} block={focusBlockObj} />
        ) : (
          <PageHeader page={page} />
        )}
        {/* journal days show properties only when they have values (e.g. a Thymer journal's Focus/Reflections) */}
        {!focus && c && (c.fields.length > 0 || Object.keys(page.props ?? {}).length > 0) && (!isJournal || Object.keys(page.props ?? {}).length > 0) && <PageProperties page={page} collection={c} />}
        {/* what links here through a property is this page's other properties, so it follows them */}
        {!focus && !isJournal && <Relations key={page.id} pageId={page.id} />}
        {!focus && isAgentPage(page) && (
          <Boundary area="The agent console" resetKey={page.id}>
            <AgentBar page={page} />
          </Boundary>
        )}
        {!focus && isJournal && !page.deleted && <JournalTasks key={page.id} page={page} />}
        {!focus && c?.related && !isJournal && <RelatedQuery query={c.related} page={page} />}
        <div style={{ marginTop: 14 }}>
          {focus ? (
            focusBlockObj ? (
              <Outliner pageId={page.id} rootId={focus} includeRoot instanceKey={key} readOnly={pageReadOnly} hang />
            ) : (
              <div className="empty-state">This block was deleted.</div>
            )
          ) : (
            <Outliner pageId={page.id} instanceKey={key} docMode={!!page.docMode} readOnly={pageReadOnly} placeholder={isJournal ? `${isTouch() ? 'Tap' : 'Click'} to write about your day…` : undefined} hang />
          )}
          {!pageReadOnly && <OutlinerFooter instanceKey={key} />}
        </div>
        {!focus && isAgentPage(page) && (
          <Boundary area="This agent’s activity" resetKey={page.id}>
            <AgentActivity page={page} />
          </Boundary>
        )}
        {!focus && <SubPages page={page} />}
        {!focus && <References page={page} panelId={panelId} />}
        {focus && focusBlockObj && <BlockRefs block={focusBlockObj} panelId={panelId} />}
        <Boundary area="Comments" resetKey={key}>
          <PageComments page={page} outlineKey={key} />
        </Boundary>
      </div>
    </InlineContext.Provider>
  );
}

function PageHeader({ page }: { page: Page }) {
  const c = app.store.collection(page.collectionId);
  const ref = useRef<HTMLTextAreaElement>(null);
  const [title, setTitle] = useState(page.title);
  const [bannerAnchor, setBannerAnchor] = useState<HTMLButtonElement | null>(null);
  const [iconPick, setIconPick] = useState<DOMRect | null>(null);
  const editingTitle = useRef(false);
  const cancelingTitle = useRef(false);
  useEffect(() => {
    if (!editingTitle.current) setTitle(page.title);
  }, [page.title]);
  useEffect(() => {
    autosize(ref.current);
  }, [title]);
  // a title wraps onto more or fewer lines when its column changes width (a panel split, the comments margin opening)
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === w) return;
      w = el.clientWidth;
      autosize(el);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const path = app.ws.pagePath(page.id);
  const isJournal = !!page.journalDate;

  const commitTitle = () => {
    editingTitle.current = false;
    if (cancelingTitle.current) {
      cancelingTitle.current = false;
      setTitle(page.title);
      return;
    }
    const t = title.trim();
    if (t && t !== page.title) {
      const dup = app.store.pageByTitle(t);
      if (dup && dup.id !== page.id) app.toast({ title: 'Another page has this title', message: 'Links to this title will point to the older page.', kind: 'error' });
      app.ws.renamePage(page.id, t);
    } else setTitle(page.title);
  };

  const choice = page.banner?.startsWith('sage:') ? page.banner.slice(5) : null;
  const band = useBand(choice, page.title);
  const changeBanner = (value: Choice | null) => {
    const current = app.store.page(page.id);
    if (current && !current.deleted && !app.readOnly.get()) app.ws.updatePage(page.id, { banner: value ? 'sage:' + value : null });
  };
  const trashed = useData(app.store, () => !!app.store.trashOf(app.store.pages.get(page.id)), [page.id]);
  const readOnly = useObservable(app.readOnly) || trashed;
  return (
    <div className={cx('page-head', page.banner && 'section-band page-band')} {...band}>
      <div className="page-writing">
        <div className="row-flex" style={{ gap: 6, flexWrap: 'wrap' }}>
          {c && (
            <button className="collection-chip" onClick={(e) => app.navigate({ kind: 'collection', collectionId: c.id }, { aside: aside(e) })}>
              <i aria-hidden="true" className={'ti ' + (c.icon ?? 'ti-folder')} /> {c.name}
            </button>
          )}
          {path.map((p) => (
            <button key={p.id} className="collection-chip" data-preview={'page:' + p.id} onClick={(e) => app.openPage(p.id, { aside: aside(e) })}>
              <i aria-hidden="true" className="ti ti-corner-down-right" /> {pageTitle(p)}
            </button>
          ))}
        </div>
        <div className="page-title">
          {page.icon && !isJournal && (
            <i
              aria-hidden="true"
              className={'ti page-icon ' + page.icon}
              style={readOnly ? { cursor: 'default' } : undefined}
              onClick={(e) => {
                if (!readOnly) setIconPick(e.currentTarget.getBoundingClientRect());
              }}
            />
          )}
          {isJournal ? (
            <div>{journalTitle(page.journalDate!)}</div>
          ) : (
            <textarea
              ref={ref}
              className="title-input"
              data-title-for={page.id}
              readOnly={readOnly}
              rows={1}
              value={title}
              placeholder="Untitled"
              onFocus={() => (editingTitle.current = true)}
              onChange={(e) => setTitle(e.target.value.replace(/\n/g, ''))}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (composing(e)) return;
                if (e.key === 'Enter' || (e.key === 'ArrowDown' && !e.shiftKey)) {
                  e.preventDefault();
                  commitTitle();
                  if (readOnly) return;
                  const first = app.store.childrenOf(page.id, null)[0];
                  const key = `${app.activePanel.id}:${page.id}:`;
                  if (first) focusBlock(key, first.id, 0);
                  else focusBlock(key, app.ws.createBlock({ pageId: page.id }).id, 0);
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  cancelingTitle.current = true;
                  setTitle(page.title);
                  (e.target as HTMLTextAreaElement).blur();
                }
              }}
            />
          )}
          <button className="icon-btn title-menu" title="Page options" aria-label="Page options" onClick={e => {
            const button = e.currentTarget;
            openMenu(button.getBoundingClientRect(), pageMenu(page, setIconPick, () => setBannerAnchor(button)));
          }}>
            <i aria-hidden="true" className="ti ti-dots" />
          </button>
        </div>
        {isJournal && <JournalNav date={page.journalDate!} />}
      </div>
      {choice ? (
        <Illustration key={page.id} value={choice} title={page.title} onPick={readOnly ? undefined : changeBanner} />
      ) : page.banner ? <Banner url={page.banner} /> : null}
      {bannerAnchor && !readOnly && (
        <ScenePicker anchor={bannerAnchor} value={choice} title={page.title} onPick={changeBanner} close={() => setBannerAnchor(null)} />
      )}
      {iconPick && (
        <IconPicker
          anchor={iconPick}
          onClose={() => setIconPick(null)}
          onPick={(icon) => {
            app.ws.updatePage(page.id, { icon });
            setIconPick(null);
          }}
        />
      )}
    </div>
  );
}

export function JournalNav({ date }: { date: string }) {
  const go = (d: string) => app.navigate({ kind: 'journal', date: d }, { replace: true });
  return (
    <div className="journal-nav">
      <button onClick={() => go(iso(addDays(fromIso(date), -1)))} title="Previous day">
        <i aria-hidden="true" className="ti ti-chevron-left" />
      </button>
      <button onClick={() => go(todayIso())}>Today</button>
      <button onClick={() => go(iso(addDays(fromIso(date), 1)))} title="Next day">
        <i aria-hidden="true" className="ti ti-chevron-right" />
      </button>
      <button title="Go to a day" aria-haspopup="dialog" onClick={(e) => {
        const trigger = e.currentTarget;
        openDatePicker({
          anchor: trigger.getBoundingClientRect(), value: date, title: 'Go to a day', allowClear: false, navigate: true,
          onPick: (d) => d && go(d.date),
          onClose: () => trigger.focus({ preventScroll: true }),
        });
      }}>
        <i aria-hidden="true" className="ti ti-calendar" />
      </button>
    </div>
  );
}

/** A page in the trash says so, when and by whom, with a way to restore it; one in a collection that's in the
    trash offers to restore the collection. */
function TrashBanner({ page }: { page: Page }) {
  const where = useData(app.store, () => app.store.trashOf(page), [page]);
  if (!where) return null;
  const by = trashedByOf(page);
  return (
    <div className="related-box row-flex trash-banner" style={{ background: 'var(--accent-bg)' }}>
      <i aria-hidden="true" className="ti ti-trash" />
      <span className="trash-banner-text">
        {where.by === 'collection' ? (
          <>This page’s collection, “{where.collection.name}”, is in the trash.</>
        ) : (
          <>
            This page is in the trash<span className="muted"> · moved {timeAgo(trashedTime(app.store, page))}{by && by !== app.me.id ? ` by ${trasherName(by)}` : ''}</span>
          </>
        )}
      </span>
      <span className="spacer" />
      {!app.readOnly.get() &&
        (where.by === 'collection' ? (
          <button className="btn small" onClick={() => restoreCollection(where.collection.id)}>Restore collection</button>
        ) : (
          <button className="btn small" onClick={() => void restoreFromTrash([page.id])}>Restore</button>
        ))}
    </div>
  );
}

export function pageMenu(page: Page, pickIcon?: (r: DOMRect) => void, chooseScene?: () => void): MenuItem[] {
  const ws = app.ws;
  const readOnly = app.readOnly.get();
  const canEdit = !readOnly && !app.store.trashOf(page);
  const pins = app.store.setting<string[]>('pins') ?? [];
  const presets = ['linear-gradient(120deg,#a8d5c2,#e8f3ee 60%,#f7e9d7)', 'linear-gradient(120deg,#1d3b34,#3f7f6a)', 'linear-gradient(120deg,#f6d365,#fda085)', 'linear-gradient(120deg,#c2e9fb,#a1c4fd)', 'linear-gradient(120deg,#e0c3fc,#8ec5fc)'];
  const items: MenuItem[] = [
    ...(canEdit && pickIcon ? [{ id: 'icon', label: 'Set icon…', icon: 'ti-mood-smile', run: () => pickIcon(new DOMRect(window.innerWidth / 2 - 150, 160, 0, 0)) }] : []),
    ...(canEdit ? [{
      id: 'banner',
      label: page.banner ? 'Change banner' : 'Add banner',
      icon: 'ti-photo',
      submenu: [
        { id: 'match', label: 'Match page title', icon: 'ti-sparkles', sub: resolveScene('auto', page.title).name,
          run: () => ws.updatePage(page.id, { banner: 'sage:auto' }) },
        ...(chooseScene ? [{ id: 'choose', label: 'Choose illustration…', icon: 'ti-photo-search', run: chooseScene }] : []),
        { id: 'colours', label: 'Colours', head: true },
        ...presets.map((g, i) => ({ id: 'g' + i, label: <span role="img" aria-label={['Meadow', 'Forest', 'Sunset', 'Sky', 'Lilac'][i]} style={{ display: 'inline-block', width: 140, height: 16, borderRadius: 4, background: g }} />, run: () => ws.updatePage(page.id, { banner: g }) })),
        { id: 'url', label: 'Image URL…', icon: 'ti-link', run: async () => { const u = await promptDialog({ title: 'Banner image', label: 'Image URL', placeholder: 'https://…', confirmLabel: 'Set banner' }); if (u) ws.updatePage(page.id, { banner: u }); } },
        {
          id: 'up',
          label: 'Upload image…',
          icon: 'ti-upload',
          run: () => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = 'image/*';
            input.onchange = () => attach([...(input.files ?? [])].slice(0, 1), { kind: 'banner', pageId: page.id });
            input.click();
          },
        },
        ...(page.banner ? [{ id: 'rm', label: 'Remove banner', icon: 'ti-x', run: () => ws.updatePage(page.id, { banner: null }) }] : []),
      ],
    }] : []),
    ...(canEdit ? [{ id: 'doc', label: page.docMode ? 'Switch to outline mode' : 'Switch to document mode', icon: page.docMode ? 'ti-list-tree' : 'ti-file-text', run: () => ws.updatePage(page.id, { docMode: !page.docMode }) }] : []),
    ...presentPageItems(page),
    ...(canEdit ? [{ id: 'pin', label: pins.includes(page.id) ? 'Unpin' : 'Pin to sidebar', icon: 'ti-pin', run: () => togglePin(page.id) }] : []),
    ...(canEdit ? [{ id: 'sub', label: 'New sub-page', icon: 'ti-file-plus', run: () => newPage(page.collectionId, '', { parentId: page.id }) }] : []),
    ...(canEdit ? [{
      id: 'move',
      label: 'Move to collection…',
      icon: 'ti-folder-symlink',
      run: () => app.ui.update({ palette: { mode: 'move', payload: page.id } }),
    }] : []),
    ...pageStructureItems(page),
    { id: 'aside', label: 'Open aside', icon: 'ti-layout-sidebar-right', wideOnly: true, run: () => app.openPage(page.id, { aside: true }) },
    { id: 's1', sep: true },
    { id: 'link', label: 'Copy page link', icon: 'ti-link', run: () => (copyText(`${location.origin}/#/page/${page.id}`), app.toast({ title: 'Link copied', ttl: 1500 })) },
    { id: 'md', label: 'Copy as Markdown', icon: 'ti-markdown', run: () => (copyText(ws.pageMarkdown(page.id)), app.toast({ title: 'Copied as Markdown', ttl: 1500 })) },
    { id: 'mdflat', label: 'Copy without bullets', icon: 'ti-align-left', run: () => (copyText(ws.pageMarkdown(page.id, { frontmatter: false, flat: true }).trimEnd()), app.toast({ title: 'Copied without bullets', ttl: 1500 })) },
    { id: 'export', label: 'Export Markdown', icon: 'ti-download', run: () => exportPageMarkdown(page.id) },
    { id: 'hist', label: 'History…', icon: 'ti-history', run: () => openHistory(page.id) },
    ...(canEdit ? [{ id: 'cmt', label: 'Comment on page', icon: 'ti-message-plus', run: () => setTimeout(() => commentOnPage(outlinerKey(app.activePanel.id, page.id), page.id)) }] : []),
    { id: 'cmts', label: 'Comments…', icon: 'ti-messages', run: () => setTimeout(() => openPageComments(outlinerKey(app.activePanel.id, page.id), page.id)) },
    // what plugins add for this page, under their own rule
    ...(pluginHost.pageMenuItems(page).length ? [{ id: 's-plugins', sep: true }, ...pluginHost.pageMenuItems(page)] : []),
    ...(!readOnly
      ? [
          { id: 's2', sep: true },
          ...archiveMenuItems(page),
          page.deleted
            ? { id: 'restore', label: 'Restore from trash', icon: 'ti-restore', run: () => void restoreFromTrash([page.id]) }
            : { id: 'trash', label: 'Move to trash', icon: 'ti-trash', danger: true, run: () => void moveToTrash([page.id], { leave: app.ui.get().active }) },
        ]
      : []),
  ];
  return items;
}

function JournalTasks({ page }: { page: Page }) {
  const current = useToday() === page.journalDate;
  const readOnly = useObservable(app.readOnly);
  const [shown, setShown] = useState(5);
  const plan = useData(app.store, () => app.store.linkingBlocks({ scheduledOn: page.id })
    .filter(b => inPlan(app.ws, b, page.id))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)), [page.id]);
  const mine = page.journalUser === app.me.id;
  return (
    <>
      {plan.length > 0 && (
        <QueryBox label={current ? 'Planned today' : 'Planned'} n={plan.length}>
          {plan.slice(0, shown).map(b => (
            <PlanRow key={b.id} b={b} day={mine && current ? page.journalDate : null} readOnly={readOnly} />
          ))}
          {plan.length > shown && (
            <button className="task-more-btn" onClick={() => setShown(Infinity)}>
              <i aria-hidden="true" className="ti ti-chevron-down" /> Show {plan.length - shown} more
            </button>
          )}
        </QueryBox>
      )}
      {current && <UpcomingQuery page={page} />}
    </>
  );
}

function PlanRow({ b, day, readOnly }: { b: Block; day?: string | null; readOnly: boolean }) {
  const source = useData(app.store, () => pageTitle(app.store.page(b.pageId)), [b.pageId]);
  const flag = flagByStatus(b.status);
  const done = b.status === 'done';
  return (
    <div className="plan-row">
      <button
        className="bare-btn plan-check" role="checkbox" aria-checked={done} aria-label={b.text || 'Untitled task'}
        title={flag.label} disabled={readOnly} onClick={() => app.ws.setTaskStatus(b.id, done ? 'todo' : 'done')}
      >
        <span className={cx('checkbox', done && 'done', !done && flag.icon && 'flag')} style={{ ['--flag' as string]: flag.color }}>
          {flag.icon && <i aria-hidden="true" className={'ti ' + flag.icon} />}
        </span>
      </button>
      <div className={cx('plan-text', done ? 'done' : 'task-open')}>
        <InlineText text={b.text || 'Untitled task'} />
      </div>
      <button
        className="bare-btn plan-source" title={`Show in ${source}`} aria-label={`Show in ${source}`}
        onClick={e => openLine(b.id, e)} onAuxClick={e => e.button === 1 && openLine(b.id, e)}
      >
        <span>{source}</span><i aria-hidden="true" className="ti ti-arrow-up-right" />
      </button>
      {day && !readOnly && <PlanButton compact id={b.id} day={day} />}
    </div>
  );
}

function UpcomingQuery({ page }: { page: Page }) {
  const q = useData(app.store, () => app.store.journalCollection()?.related?.trim() || DEFAULT_UPCOMING_QUERY, []);
  const matched = useData(app.store, () => app.ws.query(q, { limit: 50, vars: { journaldate: page.journalDate!, journaluser: page.journalUser ?? app.me.id, journalpage: page.id } }).blocks.filter((b) => !isExample(b)).map((b) => b.id), [q, page.id]);
  // ticking or editing a task leaves it in place until the page is reopened
  const held = useStableOrder(matched, `${q}\n${page.id}`, (id) => !!app.store.block(id));
  // A task scheduled while Upcoming is open may still be in its held rows.
  const res = q === DEFAULT_UPCOMING_QUERY ? held.filter(id => !app.store.block(id)?.scheduled?.includes(page.id)) : held;
  if (!res.length) return null;
  return (
    <QueryBox label="Upcoming" n={res.length}>
      <Outliner pageId={page.id} only={res} instanceKey={`upcoming:${page.id}`} />
    </QueryBox>
  );
}

/** A card of lines a query found (Upcoming, Related). Its header is one button that folds it: the chevron sits in
 *  the column the lines' bullets and checkboxes use, and the label starts where their text does. */
function QueryBox({ label, n, children }: { label: string; n: number; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  const id = useId();
  return (
    <div className="related-box found-box">
      <button className="related-head bare-btn" aria-expanded={open} aria-controls={id} aria-describedby={id + '-n'} onClick={() => setOpen(!open)}>
        <span className="related-icon">
          <Chevron open={open} />
        </span>
        {label}
        <span className="n" aria-hidden="true">{n}</span>
        <span id={id + '-n'} hidden>
          {n} {n === 1 ? 'line' : 'lines'}
        </span>
      </button>
      <Collapse open={open} id={id}>
        <div className="related-body">{children}</div>
      </Collapse>
    </div>
  );
}

function RelatedQuery({ query, page }: { query: string; page: Page }) {
  const q = query.replace(/\$currentpage/g, page.id).replace(/\$currentcollection/g, page.collectionId);
  const matched = useData(app.store, () => app.ws.query(q, { limit: 50 }).blocks.map((b) => b.id), [q]);
  const res = useStableOrder(matched, q, (id) => !!app.store.block(id));
  if (!res.length) return null;
  return (
    <QueryBox label="Related" n={res.length}>
      <Outliner pageId={page.id} only={res} instanceKey={`related:${page.id}`} />
    </QueryBox>
  );
}

function SubPages({ page }: { page: Page }) {
  const all = useData(app.store, () => app.store.livePages().filter((p) => p.parentId === page.id), [page.id]);
  // archived sub-pages are a list's to hide too, until asked for (an archived page shows its own, archived with it)
  const [showArchived, setShowArchived] = useState(false);
  const archived = all.length - all.filter(isListed).length;
  const subs = showArchived || page.archivedAt ? all : all.filter(isListed);
  if (!all.length) return null;
  return (
    <div className="refs-section">
      <div className="refs-title">
        <i aria-hidden="true" className="ti ti-files" /> Sub-pages <span className="n">{subs.length}</span>
        {archived > 0 && !page.archivedAt && (
          <button className="btn ghost small archived-toggle" onClick={() => setShowArchived(!showArchived)}>
            {showArchived ? 'Hide archived' : `${archived} archived`}
          </button>
        )}
      </div>
      {subs.map((p) => (
        <div key={p.id} className={cx('nav-item', !!p.archivedAt && 'archived')} onClick={(e) => app.openPage(p.id, { aside: aside(e) })}>
          <i aria-hidden="true" className={'ti ' + pageIcon(p)} /> <span className="label">{pageTitle(p)}</span>
        </div>
      ))}
    </div>
  );
}

function References({ page, panelId }: { page: Page; panelId: string }) {
  const linked = useData(app.store, () => page.journalDate ? journalReferences(app.ws, page) : app.ws.backlinksTo(page), [page.id, page.title, page.journalDate]);
  const [showUnlinked, setShowUnlinked] = useState(false);
  const [filter, setFilter] = useState('');
  const unlinked = useMemo(() => (showUnlinked ? app.ws.unlinkedReferences(page.id) : []), [showUnlinked, page.id, page.title]);
  const groups = useMemo(() => {
    const m = new Map<string, Block[]>();
    const ids = new Set(linked.map((b) => b.id));
    const f = filter.toLowerCase();
    for (const b of linked) {
      if (app.store.ancestors(b.id).some((a) => ids.has(a.id))) continue;
      if (f && !b.text.toLowerCase().includes(f) && !pageTitle(app.store.page(b.pageId)).toLowerCase().includes(f)) continue;
      m.set(b.pageId, [...(m.get(b.pageId) ?? []), b]);
    }
    // within a page, lines read in outline order, so lines under one parent sit together under its breadcrumb
    for (const [pid, bs] of m) {
      const byId = new Map(bs.map((b) => [b.id, b]));
      m.set(pid, outlineOrder(app.store, pid, bs.map((b) => b.id)).map((id) => byId.get(id)!));
    }
    // journal pages newest first, then others
    return [...m.entries()].sort((a, b) => {
      const pa = app.store.page(a[0]);
      const pb = app.store.page(b[0]);
      return (pb?.journalDate ?? '') .localeCompare(pa?.journalDate ?? '') || (pb?.updatedAt ?? 0) - (pa?.updatedAt ?? 0);
    });
  }, [linked, filter]);
  return (
    <>
      <div className="refs-section">
        <div className="refs-title">
          <i aria-hidden="true" className="ti ti-link" /> Linked references <span className="n">{linked.length}</span>
          <span className="spacer" />
          {linked.length > 4 && <input className="input" style={{ width: 180, padding: '2px 8px', fontSize: 12.5 }} placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />}
        </div>
        {!linked.length && <div className="muted small" style={{ paddingLeft: 4 }}>No pages link here yet. Type [[{pageTitle(page)}]] anywhere to link.</div>}
        {groups.map(([pid, bs]) => (
          <div key={pid} className="ref-page">
            <div className="ref-page-title" data-preview={'page:' + pid} onClick={(e) => app.openPage(pid, { aside: aside(e) })}>
              <i aria-hidden="true" className={'ti ' + pageIcon(app.store.page(pid))} /> {pageTitle(app.store.page(pid))}
            </div>
            {bs.map((b, i) => {
              // lines under the same parent share one breadcrumb, shown above the first of them
              const anc = app.store.ancestors(b.id);
              const same = i > 0 && bs[i - 1].parentId === b.parentId;
              return (
                <div key={b.id}>
                  {anc.length > 0 && !same && (
                    <div className="ref-crumb">
                      {anc.map((a, j) => (
                        <span key={a.id}>
                          {j > 0 && ' › '}
                          <span className="crumb" title="Open this block" onClick={(e) => app.openPage(pid, { focus: a.id, aside: aside(e) })}>{crumbLabel(a.text)}</span>
                        </span>
                      ))}
                    </div>
                  )}
                  <Outliner showTaskSource pageId={pid} rootId={b.id} includeRoot instanceKey={`ref:${panelId}:${page.id}:${b.id}`} />
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {!page.journalDate && (
        <div className="refs-section" style={{ marginTop: 16 }}>
          <button type="button" className="refs-title bare-btn" aria-expanded={showUnlinked} onClick={() => setShowUnlinked(!showUnlinked)}>
            <Chevron open={showUnlinked} /> Unlinked references
            {showUnlinked && <span className="n">{unlinked.length}</span>}
          </button>
          <Collapse open={showUnlinked}>
            {unlinked.map((b) => (
              <div key={b.id} className="row-flex" style={{ padding: '3px 4px' }}>
                <span className="muted small" style={{ minWidth: 120 }}>{pageTitle(app.store.page(b.pageId))}</span>
                <span style={{ flex: 1 }} className="small"><InlineText text={b.text} /></span>
                <button
                  className="btn small"
                  onClick={() => {
                    const re = new RegExp(`(?<!\\[\\[)\\b(${page.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b(?!\\]\\])`, 'i');
                    app.ws.updateBlock(b.id, { text: b.text.replace(re, '[[$1]]') });
                  }}
                >
                  Link
                </button>
              </div>
            ))}
          </Collapse>
        </div>
      )}
    </>
  );
}

function BlockRefs({ block, panelId }: { block: Block; panelId: string }) {
  const refs = useData(app.store, () => app.store.linkingBlocks({ blockId: block.id }), [block.id]);
  if (!refs.length) return null;
  return (
    <div className="refs-section">
      <div className="refs-title">
        <i aria-hidden="true" className="ti ti-link" /> References to this block <span className="n">{refs.length}</span>
      </div>
      {refs.map((b) => (
        <div key={b.id} className="ref-page">
          <div className="ref-page-title" data-preview={'page:' + b.pageId} onClick={(e) => app.openPage(b.pageId, { aside: aside(e) })}>
            {pageTitle(app.store.page(b.pageId))}
          </div>
          <Outliner showTaskSource pageId={b.pageId} rootId={b.id} includeRoot instanceKey={`bref:${panelId}:${b.id}`} />
        </div>
      ))}
    </div>
  );
}

/** Logseq-style journal: today on top, then previous days, scrolling back in time */
export function JournalStream({ date, panelId }: { date: string; panelId: string }) {
  const me = useObservable(app.sync, (s) => s.you?.id) ?? app.me.id;
  const isToday = date === todayIso();
  const page = useData(app.store, () => app.store.journalPage(date, me) ?? null, [date, me]);
  const readOnly = useObservable(app.readOnly);
  const [count, setCount] = useState(5);
  const past = useData(
    app.store,
    () =>
      app.store
        .livePages()
        .filter((p) => p.journalDate && p.journalUser === me && p.journalDate < date && app.store.childrenOf(p.id, null).length > 0)
        .sort((a, b) => b.journalDate!.localeCompare(a.journalDate!))
        .slice(0, count),
    [date, me, count],
  );
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => es[0].isIntersecting && setCount((c) => c + 5));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div className="journal-stream">
      {page ? <PageView pageId={page.id} panelId={panelId} /> : <UnwrittenDay date={date} me={me} panelId={panelId} readOnly={readOnly} />}
      {isToday &&
        past.map((p) => (
          <PastJournalDay key={p.id} page={p} panelId={panelId} readOnly={readOnly} />
        ))}
      {isToday && <div ref={sentinel} style={{ height: 40 }} />}
    </div>
  );
}

function PastJournalDay({ page, panelId, readOnly }: { page: Page; panelId: string; readOnly: boolean }) {
  const calcTexts = useData(app.store, () => app.store.blocksOfPage(page.id).flatMap((b) => (b.text?.includes('`') ? [b.text] : [])), [page.id]);
  const scope = useMemo(() => (calcTexts.length ? buildScope(calcTexts) : undefined), [calcTexts]);
  const inline = useMemo(() => ({ depth: 0, calc: scope, pageId: page.id }), [scope, page.id]);
  return (
    <div className={cx('page', page.docMode && 'doc')} style={{ paddingTop: 0, paddingBottom: 24 }}>
      <div style={{ borderTop: '1px solid var(--line)', paddingTop: 28 }}>
        <button type="button" className="bare-btn page-title" style={{ fontSize: 26, cursor: 'pointer' }} onClick={(e) => app.navigate({ kind: 'journal', date: page.journalDate! }, { aside: aside(e) })}>
          {journalTitle(page.journalDate!)}
        </button>
        <InlineContext.Provider value={inline}>
          <Outliner pageId={page.id} instanceKey={`${panelId}:stream:${page.id}`} docMode={!!page.docMode} readOnly={readOnly} hang />
        </InlineContext.Provider>
      </div>
    </div>
  );
}

/** A day nobody has written in yet. It's laid out as a written day is (collection chip, title, day navigation,
    outline, references), so stepping between days moves nothing, and lines due on it or linking to it show
    below. The page itself is only made when someone writes in it. */
function UnwrittenDay({ date, me, panelId, readOnly }: { date: string; me: string; panelId: string; readOnly: boolean }) {
  const jc = useData(app.store, () => app.store.journalCollection() ?? null, []);
  // the page this day will be: the id it gets when it's made, so lines scheduled on it are found too
  const day = useMemo(() => ({ id: app.ws.journalPageId(date, me), title: date, journalDate: date, journalUser: me, collectionId: jc?.id ?? 'journal' }) as Page, [date, me, jc?.id]);
  return (
    <div className="page">
      <div className="page-head">
        <div className="row-flex" style={{ gap: 6, flexWrap: 'wrap' }}>
          {jc && (
            <button className="collection-chip" onClick={(e) => app.navigate({ kind: 'collection', collectionId: jc.id }, { aside: aside(e) })}>
              <i aria-hidden="true" className={'ti ' + (jc.icon ?? 'ti-folder')} /> {jc.name}
            </button>
          )}
        </div>
        <div className="page-title">
          <div>{journalTitle(date)}</div>
        </div>
        <JournalNav date={date} />
      </div>
      <JournalTasks page={day} />
      <div style={{ marginTop: 14 }}>
        {readOnly ? (
          <div className="muted">Nothing written on this day. You have read-only access to this workspace.</div>
        ) : (
          <div className="outliner hang">
            <button
              className="bare-btn add-block"
              onClick={() => app.ws.transact(() => {
                const p = app.ws.journal(date, me);
                const b = app.ws.createBlock({ pageId: p.id });
                setTimeout(() => focusBlock(`${panelId}:${p.id}:`, b.id, 0), 30);
              })}
            >
              {isTouch() ? 'Tap' : 'Click'} to write about this day…
            </button>
          </div>
        )}
      </div>
      <References page={day} panelId={panelId} />
    </div>
  );
}
