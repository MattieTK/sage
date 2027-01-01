import { useLayoutEffect, useRef, useState } from 'react';

const icon = (name: string) => <i aria-hidden="true" className={'ti ti-' + name} />;
const statuses = [
  { name: 'Planned', tone: 'blue' },
  { name: 'In progress', tone: 'amber' },
  { name: 'Done', tone: 'green' },
] as const;
// `day` counts working days from Monday 8 June, the day the story above begins.
const pages = [
  { id: 'workshop', title: 'Workshop', icon: 'users', day: 5, status: 1, by: 'Maya' },
  { id: 'reading', title: 'Reading group', icon: 'books', day: 2, status: 1, by: 'Jo' },
  { id: 'welcome', title: 'Welcome pack', icon: 'gift', day: 3, status: 2, by: 'Maya' },
  { id: 'garden', title: 'Garden party', icon: 'plant-2', day: 9, status: 0, by: 'You' },
  { id: 'trip', title: 'Summer trip', icon: 'map-2', day: 7, status: 0, by: 'You' },
];
const views = [
  { id: 'board', name: 'Board', icon: 'layout-kanban', text: 'See what’s in progress. Each column is a status.' },
  { id: 'table', name: 'Table', icon: 'table', text: 'Compare every property side by side.' },
  { id: 'calendar', name: 'Calendar', icon: 'calendar', text: 'Check what lands on which day.' },
  { id: 'gallery', name: 'Gallery', icon: 'layout-grid', text: 'Browse by cover when looks help.' },
] as const;
type View = typeof views[number]['id'];
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const date = (day: number) => 8 + day + (day > 4 ? 2 : 0);

// The same five pages in each view. A card keeps its identity as it moves, so you can follow it.
export function Organise() {
  const [view, setView] = useState<View>('board');
  const [status, setStatus] = useState(() => Object.fromEntries(pages.map(p => [p.id, p.status])));
  const stage = useRef<HTMLDivElement>(null);
  const before = useRef<Map<string, DOMRect> | null>(null);
  const remember = () => {
    before.current = new Map(Array.from(stage.current!.querySelectorAll<HTMLElement>('[data-page]'), e => [e.dataset.page!, e.getBoundingClientRect()]));
  };
  useLayoutEffect(() => {
    const from = before.current;
    before.current = null;
    if (!from || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const card of stage.current!.querySelectorAll<HTMLElement>('[data-page]')) {
      const old = from.get(card.dataset.page!), now = card.getBoundingClientRect();
      if (!old || !now.width || (old.x === now.x && old.y === now.y && old.width === now.width)) continue;
      card.animate?.([
        { transform: `translate(${old.x - now.x}px, ${old.y - now.y}px)`, width: old.width + 'px', zIndex: 1 },
        { transform: 'none', width: now.width + 'px', zIndex: 1 },
      ], { duration: 420, easing: 'cubic-bezier(.22,1,.36,1)' });
    }
  }, [view, status]);

  const card = (p: typeof pages[number]) => {
    const s = statuses[status[p.id]];
    return <li key={p.id} data-page={p.id}>
      {view === 'gallery' && <div className={'hm-cover hm-cover-' + p.id} aria-hidden="true">{icon(p.icon)}</div>}
      <strong>{icon(p.icon)}{p.title}</strong>
      <button className={'hm-status ' + s.tone} aria-label={`${p.title}: ${s.name}. Change the status`}
        onClick={() => { remember(); setStatus(prev => ({ ...prev, [p.id]: (prev[p.id] + 1) % statuses.length })); }}>{s.name}</button>
      <span className="hm-when">{days[p.day % 5]} {date(p.day)} Jun</span>
      <span className="hm-by">{p.by}</span>
    </li>;
  };
  return <section className="hm-panel-wrap" id="organise">
    <div className="hm-panel hm-organise">
      <div className="hm-panel-head">
        <h2>The same pages, <em>your way round.</em></h2>
        <p>A collection gives pages properties like a status or a date. Look at them however suits the question.</p>
        <div className="hm-parts" role="group" aria-label="Choose a view">
          {views.map(v => <button key={v.id} aria-pressed={v.id === view} onClick={() => { if (v.id !== view) remember(); setView(v.id); }}>{icon(v.icon)}{v.name}</button>)}
        </div>
      </div>
      <div className="hm-stage" data-view={view} ref={stage}>
        <div className="hm-stage-bar"><strong>{icon('folder')} Projects</strong><span aria-live="polite">{views.find(v => v.id === view)!.text}</span></div>
        {view === 'board' ? <div className="hm-columns">{statuses.map((s, i) => <div key={s.name}>
          <h3><span className={'hm-status ' + s.tone}>{s.name}</span></h3>
          <ul>{pages.filter(p => status[p.id] === i).map(card)}</ul>
        </div>)}</div>
          : view === 'calendar' ? <div className="hm-days">{Array.from({ length: 10 }, (_, day) => <div key={day}>
            <h3><span>{days[day % 5]}</span> {date(day)}</h3>
            <ul>{pages.filter(p => p.day === day).map(card)}</ul>
          </div>)}</div>
            : <ul className={'hm-' + view}>{pages.map(card)}</ul>}
      </div>
      <p className="hm-panel-note">Click a status to change it, then switch view. It’s the same page, so it’s changed there too.</p>
    </div>
  </section>;
}
