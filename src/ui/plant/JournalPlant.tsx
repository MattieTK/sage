import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { addDays, fromIso } from '../../../shared/dates';
import { app } from '../../client/app';
import { useMedia } from '../../client/media';
import { useData, useObservable } from '../../client/observable';
import { SceneArt, useDarkArt } from '../illustrations/Illustration';
import { paperGradient } from '../illustrations/art';
import { garden } from './activity';
import { describePlant, fullEntry, journalWeek, journeys, previewDay, type PlantView } from './growth';
import { sageArt } from './sageArt';
import { Watering } from './Watering';
import './plant.css';

function Sprig({ view, dark, water = 0 }: { view: PlantView; dark: boolean; water?: number }) {
  const { growth, health, stress, wear, recovering } = view;
  const src = useMemo(
    () => 'data:image/svg+xml,' + encodeURIComponent(sageArt(growth, health, dark, { stress, wear, recovering })),
    [growth, health, dark, stress, wear, recovering],
  );
  return (
    <span className="plant-art" aria-hidden="true">
      <img src={src} alt="" draggable={false} />
      {water > 0 && <Watering key={water} growth={growth} dark={dark} />}
    </span>
  );
}

function advice(view: PlantView, wroteToday: boolean) {
  if (view.dead) return 'Your sage has dried out after a long break. Start writing again or plant a fresh seed whenever you’re ready.';
  if (view.recovering)
    return wroteToday
      ? 'The stems are lifting. Regular visits will help the new leaves unfold.'
      : 'Your sage is recovering. A little time in your journal will help it put out fresh leaves.';
  if (view.health < 55) return 'The leaves are drooping. Writing in your journal helps them perk up again.';
  if (view.growth === 100) return 'Your sage is full grown. Keeping up with your journal helps it flower.';
  if (!wroteToday) return 'New pages and notes help your sage grow. Writing about your day keeps its leaves healthy.';
  return 'Your sage grows a little each day you come back. The more you write in your journal, the fuller its leaves become.';
}

function previewTip(view: PlantView, day: number) {
  if (view.dead) return 'After a long break, the stems have dried out. The next entry starts a new plant.';
  if (view.days === 1 && day > 1 && !view.elapsed) return 'A new sprout takes root. All your journal entries are still here.';
  if (view.elapsed === 1) return 'Your sage can take a short break. The leaves are still holding their shape.';
  if (view.elapsed > 1) {
    if (view.health < 35) return 'The lower leaves fall first. The roots are still alive and the plant can recover.';
    if (view.growth < 45) return 'A young plant has shallow roots, so its leaves droop sooner during a break.';
    if (view.stress < 0.2) return 'An established plant can weather a short break. The flowers draw in and the leaves soften.';
    return 'The stems bow and older leaves turn gold. Writing again will help them lift.';
  }
  if (view.recovering)
    return view.stress > 0.2
      ? 'The first fresh leaves appear while older ones still curl. Each day of writing helps them lift.'
      : 'New tips are opening. A few more visits will help the older leaves fill out again.';
  if (view.growth === 100) return 'Your sage is full grown. Writing regularly in your journal helps it stay in flower.';
  if (view.growth < 30) return 'The first leaves open. New pages and notes help your sage grow a little each day.';
  return 'New shoots branch out as you write. Your sage grows gradually as you return.';
}

function Meter({ name, value }: { name: string; value: number }) {
  return (
    <div className="plant-meter" role="meter" aria-label={name} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      {name}
      <span>
        <span style={{ width: value + '%' }} />
      </span>
      <b>{value}%</b>
    </div>
  );
}

function PlantGuide({
  view,
  day,
  week,
  dark,
  replant,
  pin,
}: {
  view: PlantView;
  day: string;
  week: number[];
  dark: boolean;
  replant: () => void;
  pin: () => void;
}) {
  const [sample, setSample] = useState(0);
  const [pour, setPour] = useState(0);
  const [journey, setJourney] = useState(journeys[0]);
  const goTo = (n: number) => {
    setSample(n);
    setPour(0);
  };
  const reduce = useMedia('(prefers-reduced-motion: reduce)');
  const showing = sample ? previewDay(sample, journey) : view;
  const activity = journey.lines[sample - 1] ? 'Writing' : 'Away';
  const caption = sample ? 'Day ' + sample + ' · ' + activity : 'Your sage';
  const scene = showing.dead || showing.health < 35 ? 'dunes' : 'valley';
  return (
    <>
      <div className="plant-landscape" data-preview={!!sample} style={{ backgroundImage: paperGradient(scene, dark) }}>
        <SceneArt id={scene} dark={dark} />
        <div>
          <small>{caption}</small>
          <strong>{showing.stage}</strong>
        </div>
        <Sprig view={showing} dark={dark} water={pour} />
      </div>
      <div className="plant-details">
        <Meter name="Growth" value={showing.growth} />
        <Meter name="Health" value={showing.health} />
        {sample ? (
          <div className="plant-timeline">
            <select
              aria-label="Growth journey"
              value={journey.name}
              onChange={(e) => {
                const next = journeys[e.target.selectedIndex];
                setJourney(next);
                goTo(next.focusDay);
              }}
            >
              {journeys.map((j) => (
                <option key={j.name}>{j.name}</option>
              ))}
            </select>
            <div>
              <button className="icon-btn" aria-label="Previous preview day" disabled={sample === 1} onClick={() => goTo(sample - 1)}>
                <i className="ti ti-chevron-left" />
              </button>
              <div className="plant-track">
                <div aria-hidden="true">
                  {journey.lines.map((n, i) => (
                    <span key={i} data-away={!n} data-current={i + 1 === sample} style={{ height: 4 + n * 2 }} />
                  ))}
                </div>
                <input
                  type="range"
                  min={1}
                  max={journey.lines.length}
                  value={sample}
                  aria-label="Preview day"
                  aria-valuetext={caption + ', ' + showing.stage}
                  onChange={(e) => goTo(+e.target.value)}
                />
              </div>
              <button
                className="icon-btn"
                aria-label="Next preview day"
                disabled={sample === journey.lines.length}
                onClick={() => goTo(sample + 1)}
              >
                <i className="ti ti-chevron-right" />
              </button>
            </div>
          </div>
        ) : (
          <div className="plant-week">
            <span>Recent journal entries</span>
            <div aria-label="Last seven days">
              {week.map((chars, i) => {
                const date = addDays(fromIso(day), i - 6).toLocaleDateString(undefined, { weekday: 'long' });
                return (
                  <span
                    key={i}
                    title={date + (chars ? ' · Written' : ' · No entry')}
                    data-written={!!chars}
                    style={chars ? { opacity: 0.52 + (0.48 * chars) / fullEntry } : undefined}
                  />
                );
              })}
            </div>
          </div>
        )}
        <p>{sample ? previewTip(showing, sample) : advice(view, week[6] > 0)}</p>
        {view.dead && !sample && (
          <button className="btn small primary" onClick={replant}>
            Plant again
          </button>
        )}
      </div>
      <div className="plant-footer">
        <button
          className="bare-btn"
          onClick={() => {
            pin();
            goTo(sample ? 0 : journey.focusDay);
          }}
        >
          <i aria-hidden="true" className={'ti ' + (sample ? 'ti-arrow-left' : 'ti-plant-2')} />
          {sample ? 'My plant' : 'Preview growth'}
        </button>
        {sample ? (
          !reduce &&
          !showing.dead && (
            <button className="bare-btn" onClick={() => setPour((n) => n + 1)}>
              <i aria-hidden="true" className="ti ti-droplet" /> Water
            </button>
          )
        ) : (
          <button
            className="icon-btn"
            aria-label="Plant settings"
            title="Plant settings"
            onClick={() => app.navigate({ kind: 'settings', tab: 'appearance' })}
          >
            <i aria-hidden="true" className="ti ti-settings" />
          </button>
        )}
      </div>
    </>
  );
}

export function JournalPlant() {
  const state = useObservable(garden);
  if (!state) return null;
  return <PlantControl state={state} />;
}

function PlantControl({ state }: { state: NonNullable<ReturnType<typeof garden.get>> }) {
  const { plant, day, replant } = state;
  const user = useObservable(app.sync, (s) => s.you?.id) ?? app.me.id;
  const week = useData(app.store, () => journalWeek(app.store, user, day), [day, user]);
  const view = describePlant(plant, day, week);
  const dark = useDarkArt();
  const [water, setWater] = useState(0);
  const [open, setOpen] = useState<'hover' | 'pinned' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const pin = () => {
    clearTimeout(timer.current);
    setOpen('pinned');
  };
  const close = () => {
    clearTimeout(timer.current);
    setOpen(null);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (root.current?.contains(document.activeElement)) {
        trigger.current?.focus({ preventScroll: true });
        e.stopPropagation();
        e.preventDefault();
      }
      close();
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  useEffect(() => {
    const panel = root.current?.closest('.panel');
    if (!panel) return;
    let last = 0,
      chars = 0;
    const type = (event: Event) => {
      const e = event as InputEvent;
      if (!(e.target instanceof Element) || !e.target.closest('.journal-stream .content.lex') || !e.data?.trim() || e.isComposing) return;
      chars += e.data.trim().length;
      if (chars < (last ? 48 : 3) || Date.now() - last < 45000) return;
      chars = 0;
      last = Date.now();
      setWater((n) => n + 1);
    };
    panel.addEventListener('input', type, true);
    return () => panel.removeEventListener('input', type, true);
  }, []);
  return (
    <div className="plant-dock">
      <div
        className="plant-control"
        ref={root}
        onPointerEnter={(e) => {
          clearTimeout(timer.current);
          if (e.pointerType === 'mouse' && !open) timer.current = setTimeout(() => setOpen('hover'), 240);
        }}
        onPointerLeave={() => {
          clearTimeout(timer.current);
          if (open === 'hover') timer.current = setTimeout(close, 220);
        }}
        onBlur={(e) => {
          if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close();
        }}
      >
        <button
          ref={trigger}
          type="button"
          className="bare-btn plant-trigger"
          aria-label="Your sage plant"
          aria-description={view.stage + ', ' + view.growth + '% grown, ' + view.health + '% health'}
          aria-expanded={!!open}
          aria-controls={open ? id : undefined}
          aria-haspopup="dialog"
          onClick={() => (open === 'pinned' ? close() : pin())}
        >
          <Sprig view={view} dark={dark} water={water} />
        </button>
        {open && (
          <div className="plant-guide" role="dialog" aria-label="Your sage plant" id={id} onFocus={pin}>
            <PlantGuide view={view} week={week} day={day} dark={dark} replant={replant} pin={pin} />
          </div>
        )}
      </div>
    </div>
  );
}
