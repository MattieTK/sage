// View options for a collection view: layout, filter (rules, or the query language with autocomplete), sort,
// grouping and which properties show. Changes apply immediately and sync to everyone.
import { useId } from 'react';
import type { Collection, TaskProgress, View, ViewType } from '../../../shared/types';
import { useObservable } from '../../client/observable';
import { progressLabels } from './taskProgress';
import { app } from '../../client/app';
import { Popover } from '../Menu';
import { FIELD_ICONS } from '../Properties';
import { cx } from '../util';
import { ViewFilter } from './ViewFilter';
import { ShowArchivedOption } from '../archive';

const LAYOUTS: [ViewType, string, string][] = [
  ['table', 'Table', 'ti-table'],
  ['board', 'Board', 'ti-layout-kanban'],
  ['list', 'List', 'ti-list'],
  ['gallery', 'Gallery', 'ti-layout-grid'],
  ['calendar', 'Calendar', 'ti-calendar-month'],
];

const GROUPABLE = ['choice', 'user', 'record', 'checkbox', 'tag', 'text'];
export const groupableFields = (c: Collection) => c.fields.filter((f) => GROUPABLE.includes(f.type));

/** the change that switches a view to layout `t`: a board gets a property to group by and a calendar
    a date, when the view has none yet (the view options and collection settings both use this) */
export function layoutPatch(c: Collection, v: View, t: ViewType): Partial<View> {
  const patch: Partial<View> = { type: t };
  const group = c.fields.find((f) => f.type === 'choice')?.id ?? groupableFields(c)[0]?.id;
  const date = c.fields.find((f) => f.type === 'datetime')?.id;
  if (t === 'board' && !v.groupFieldId && group) patch.groupFieldId = group;
  if (t === 'calendar' && !v.dateFieldId && date) patch.dateFieldId = date;
  return patch;
}

export function ViewOptions({ c, view: v, anchor, focusRule, onClose }: { c: Collection; view: View; anchor: DOMRect; /** the filter rule to open on (a chip under the tabs was clicked) */ focusRule?: number | null; onClose: () => void }) {
  const readOnly = useObservable(app.readOnly);
  const progressId = useId();
  const progress = v.taskProgress ?? 'all';
  const upd = (p: Partial<View>) => app.ws.updateView(c.id, v.id, p);
  const shown = v.fieldIds ?? (v.type === 'table' ? c.fields.map((f) => f.id) : []);
  const toggleField = (id: string) => upd({ fieldIds: shown.includes(id) ? shown.filter((x) => x !== id) : [...shown, id] });
  const groupable = groupableFields(c);
  const dateFields = c.fields.filter((f) => f.type === 'datetime');
  const sortable: [string, string][] = [['title', 'Title'], ['modified', 'Last modified'], ['created', 'Created'], ['custom', 'Custom order (drag)'], ...c.fields.filter((f) => f.type !== 'formula').map((f) => [f.id, f.label] as [string, string])];
  const dynamicSources = c.kind === 'dynamic' ? app.store.liveCollections().filter((x) => x.kind !== 'dynamic') : [];
  const selectedSources = v.sources?.length ? v.sources : dynamicSources.map((x) => x.id);
  const switchLayout = (t: ViewType) => upd(layoutPatch(c, v, t));

  return (
    <Popover x={anchor.right - 360} y={anchor.bottom + 6} anchorBottom={anchor.top} onClose={onClose} width={360} className="view-options">
      <section>
        <div className="vo-label">Layout</div>
        <div className="seg vo-seg">
          {LAYOUTS.map(([t, label, icon]) => (
            <button key={t} className={cx(v.type === t && 'on')} title={label} disabled={readOnly} onClick={() => switchLayout(t)}>
              <i aria-hidden="true" className={'ti ' + icon} />
            </button>
          ))}
        </div>
      </section>

      <section>
        <ViewFilter c={c} view={v} focusRule={focusRule} onClose={onClose} />
      </section>

      <section className="vo-grid">
        <label className="vo-label" htmlFor="vo-sort">Sort</label>
        <div className="vo-row">
          <select id="vo-sort" className="input" value={v.sortFieldId ?? 'modified'} disabled={readOnly} onChange={(e) => upd({ sortFieldId: e.target.value })}>
            {sortable.map(([id, l]) => (
              <option key={id} value={id}>{l}</option>
            ))}
          </select>
          {v.sortFieldId !== 'custom' && (
            <button className="btn" title="Direction" disabled={readOnly} onClick={() => upd({ sortDir: v.sortDir === 'desc' ? 'asc' : 'desc' })}>
              <i aria-hidden="true" className={'ti ' + (v.sortDir === 'desc' ? 'ti-sort-descending' : 'ti-sort-ascending')} /> {v.sortDir === 'desc' ? 'Desc' : 'Asc'}
            </button>
          )}
        </div>

        {(v.type === 'board' || v.type === 'list') && (
          <>
            <label className="vo-label" htmlFor="vo-group">Group by</label>
            <select id="vo-group" className="input" value={v.groupFieldId ?? ''} disabled={readOnly} onChange={(e) => upd({ groupFieldId: e.target.value || undefined })}>
              {v.type === 'list' && <option value="">No grouping</option>}
              {v.type === 'board' && !v.groupFieldId && <option value="">Choose a property…</option>}
              {groupable.map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </select>
          </>
        )}
        {(v.type === 'board' || v.type === 'gallery') && (
          <>
            <label className="vo-label" htmlFor="vo-subs">Sub-pages</label>
            <select id="vo-subs" className="input" value={v.hideSubPages ? 'hide' : 'show'} disabled={readOnly} onChange={(e) => upd({ hideSubPages: e.target.value === 'hide' ? true : undefined })}>
              <option value="show">Show</option>
              <option value="hide">Hide</option>
            </select>
          </>
        )}
        {v.type === 'calendar' && (
          <>
            <label className="vo-label" htmlFor="vo-date">Date</label>
            <select id="vo-date" className="input" value={v.dateFieldId ?? dateFields[0]?.id ?? ''} disabled={readOnly} onChange={(e) => upd({ dateFieldId: e.target.value })}>
              {dateFields.map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </select>
          </>
        )}
        {v.type === 'gallery' && (
          <>
            <label className="vo-label" htmlFor="vo-cover">Cover</label>
            <select id="vo-cover" className="input" value={v.coverFieldId ?? ''} disabled={readOnly} onChange={(e) => upd({ coverFieldId: e.target.value || undefined })}>
              <option value="">Page preview / banner</option>
              {c.fields.filter((f) => f.type === 'image' || f.type === 'file').map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </select>
          </>
        )}
      </section>

      {(v.type === 'board' || v.type === 'gallery') && (
        <section>
          <label className="vo-label" htmlFor={progressId}>Card progress</label>
          <select className="input" id={progressId} value={progress} disabled={readOnly} aria-describedby={progressId + '-hint'}
            onChange={(e) => upd({ taskProgress: e.target.value as TaskProgress })}>
            {Object.entries(progressLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <div className="vo-progress-hint" id={progressId + '-hint'}>
            {progress === 'top' ? 'Count each main task once. Expand it in the preview to check off subtasks separately.' :
              progress === 'leaves' ? 'Count standalone tasks and the ends of branches. Parents appear as headings in the preview.' :
              'Every task counts equally, including subtasks.'}
          </div>
        </section>
      )}

      {c.fields.length > 0 && (
        <section>
          <div className="vo-label">{v.type === 'table' ? 'Columns' : 'Properties on cards'}</div>
          <div className="vo-fields">
            {c.fields.map((f) => (
              <label key={f.id} className="vo-check">
                <input type="checkbox" checked={shown.includes(f.id)} disabled={readOnly} onChange={() => toggleField(f.id)} />
                <i aria-hidden="true" className={'ti ' + (f.icon ?? FIELD_ICONS[f.type])} /> <span>{f.label}</span>
              </label>
            ))}
          </div>
        </section>
      )}

      <ShowArchivedOption c={c} view={v} />

      {v.type === 'list' && (
        <section>
          <label className="vo-check">
            <input type="checkbox" checked={v.showPreviews !== false} disabled={readOnly} onChange={(e) => upd({ showPreviews: e.target.checked })} /> Show a preview of each page
          </label>
        </section>
      )}

      {c.kind === 'dynamic' && (
        <section>
          <div className="vo-label">Sources</div>
          <div className="vo-fields">
            {dynamicSources.map((x) => {
              const checked = selectedSources.includes(x.id);
              const lastSelected = checked && selectedSources.length === 1;
              return (
                <label key={x.id} className="vo-check">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={readOnly || lastSelected}
                    onChange={() => {
                      const next = checked ? selectedSources.filter((y) => y !== x.id) : [...selectedSources, x.id];
                      if (!next.length) return;
                      upd({ sources: next.length === dynamicSources.length ? [] : next });
                    }}
                  />
                  <i aria-hidden="true" className={'ti ' + (x.icon ?? 'ti-folder')} /> <span>{x.name}</span>
                </label>
              );
            })}
          </div>
        </section>
      )}
    </Popover>
  );
}
