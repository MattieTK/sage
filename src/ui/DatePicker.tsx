// One date picker for everything that sets a date: task dates in text, date properties, scheduling.
// Type natural language ("next fri 3pm", "aug 13", or "4pm" alone) or pick a day; Enter applies, Escape closes.
// Everything that applies also closes, so the picker never shows a value it has already replaced.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { addDays, formatDate, fromIso, iso, relativeDay, splitDateValue, today, todayIso } from '../../shared/dates';
import { Popover } from './Menu';
import { cx, composing } from './util';
import { Observable, useObservable } from '../client/observable';
import { isTouch } from '../client/media';
import { fullDate, JournalCalendar } from './JournalCalendar';
import type { JournalEntry } from './journalEntry';
import { quickDates, typedPick } from './datePick';

export interface PickedDate {
  date: string;
  time?: string | null;
}

interface PickerOptions {
  /** what's set now: a day, optionally with a time ("2026-11-19T15:00") */
  value?: string | null;
  title?: string;
  allowClear?: boolean;
  /** Whether a time of day can be attached (day-only filters set this false). */
  allowTime?: boolean;
  /** The pick is a day to go to, not a value to change (the journal's "Go to a day"): no time, and nothing
      that moves relative to `value`, which here is only where the calendar opens. */
  navigate?: boolean;
  onPick: (v: PickedDate | null) => void;
}

const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const firstOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);

export function DatePicker({ anchor, value, onPick, onClose, allowClear = true, allowTime = true, navigate = false, title }: PickerOptions & { anchor: DOMRect; onClose: () => void }) {
  const showTime = allowTime && !navigate;
  const set = useMemo(() => splitDateValue(value), [value]);
  /** the value being changed; null when there's none or the picker only goes to a day */
  const current = navigate ? null : set;
  const [month, setMonth] = useState(() => firstOf(set ? fromIso(set.date) : today()));
  const [q, setQ] = useState('');
  // The day Enter applies. A day under the pointer takes its place only while the pointer is on the calendar,
  // so a pointer that crossed the calendar on its way to the time row hasn't changed the day.
  const [cursor, setCursor] = useState(set?.date ?? todayIso());
  const [hover, setHover] = useState<string | null>(null);
  const shown = hover ?? cursor;
  // the time row: shut ("Add time") or a field, whose text is empty until a whole time is in it
  const [timeOpen, setTimeOpen] = useState(!!current?.time);
  const [timeText, setTimeText] = useState(current?.time ?? '');
  const time = timeOpen && /^\d{2}:\d{2}/.test(timeText) ? timeText.slice(0, 5) : null;
  const timeChanged = !navigate && time !== (current?.time ?? null);
  const activeDay = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const timeInput = useRef<HTMLInputElement>(null);
  const addTime = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // Popover opens it under the anchor, or above it when there's no room below. With room on neither side it
  // would lie over the anchor, so here it goes beside it and what's being changed stays in view. The margins
  // are Popover's own (36 below, 8 at the edges, 4 above).
  const [beside, setBeside] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const pop = body.current?.parentElement;
    if (!pop || pop.classList.contains('sheet')) return;
    const { width: w, height: h } = pop.getBoundingClientRect();
    if (anchor.bottom + 6 + h <= window.innerHeight - 36 || anchor.top - 4 - h >= 8) return;
    const x = anchor.right + 6 + w <= window.innerWidth - 8 ? anchor.right + 6 : anchor.left - 6 - w;
    if (x >= 8) setBeside({ x, y: Math.max(8, Math.floor(Math.min(anchor.top, window.innerHeight - 36 - h))) });
  }, []);
  useEffect(() => {
    // on touch the calendar is the quick path; focusing the text field would cover it with the keyboard
    if (!isTouch()) input.current?.focus();
    else if (navigate) activeDay.current?.focus({ preventScroll: true });
  }, []);

  const typed = useMemo(() => typedPick(q, cursor, time, { timeless: navigate }), [q, cursor, time, navigate]);
  useEffect(() => {
    if (!typed) return;
    setCursor(typed.date);
    setMonth(firstOf(fromIso(typed.date)));
  }, [typed?.date]);

  /** every way of choosing a day keeps the time in the time row; only typed text or the row itself changes it */
  const pick = (date: string, t: string | null = time) => {
    onPick({ date, time: navigate ? null : t });
    onClose();
  };
  /** focus the time field, and open the browser's own time picker over it when asked to */
  const toTime = (picker: boolean) => {
    const el = timeInput.current;
    if (!el) return;
    el.focus();
    if (!picker) return;
    try {
      el.showPicker();
    } catch {
      // this browser has no picker to open from here: the field is focused, and takes typing or a tap
    }
  };
  const openTime = () => {
    // the field has to exist before this click is over: a phone opens its time picker only from a tap
    flushSync(() => setTimeOpen(true));
    toTime(isTouch());
  };
  const removeTime = () => {
    if (current?.time) return pick(current.date, null);
    // a time that was only being added: nothing to write
    flushSync(() => (setTimeOpen(false), setTimeText('')));
    addTime.current?.focus();
  };

  const days = useMemo(() => {
    const start = addDays(month, -((month.getDay() + 6) % 7));
    return Array.from({ length: 42 }, (_, i) => iso(addDays(start, i)));
  }, [month]);
  const browse = (next: Date) => {
    setCursor(iso(next));
    setHover(null);
    if (navigate) setQ('');
    if (next.getMonth() !== month.getMonth() || next.getFullYear() !== month.getFullYear()) setMonth(firstOf(next));
  };
  const step = (by: number) => browse(addDays(fromIso(shown), by));
  const changeMonth = (by: number) => {
    const next = new Date(month.getFullYear(), month.getMonth() + by, 1);
    if (!navigate) return setMonth(next);
    const last = new Date(next.getFullYear(), next.getMonth() + 1, 0);
    next.setDate(Math.min(fromIso(cursor).getDate(), last.getDate()));
    browse(next);
  };
  const t = todayIso();
  const quick = quickDates(current?.date ?? null);
  const at = (d: string, tm: string | null) => formatDate(d, { weekday: true, relative: true }) + (tm ? ` at ${tm}` : '');

  const tabDay = days.includes(cursor) ? cursor : (days.find((k) => fromIso(k).getMonth() === month.getMonth()) ?? days[0]);
  const grid = (entries?: (JournalEntry | undefined)[]) => (
    <div className="dp-grid" onMouseLeave={() => setHover(null)}>
      {WEEKDAYS.map((d) => (
        <span key={d} className="dp-dow">{d}</span>
      ))}
      {days.map((k, i) => {
        const d = fromIso(k);
        const written = !!entries?.[i];
        return (
          <button
            key={k}
            className={cx('dp-day', d.getMonth() !== month.getMonth() && 'other', k === t && 'today', k === set?.date && 'selected', k === shown && 'cursor', written && 'written')}
            ref={k === cursor ? activeDay : undefined}
            tabIndex={k === tabDay ? 0 : -1}
            aria-label={fullDate.format(d)}
            aria-description={navigate ? (written ? 'Journal entry' : 'Nothing written') : undefined}
            aria-current={k === t ? 'date' : undefined}
            onClick={() => pick(k)}
            onMouseEnter={() => setHover(k)}
            onFocus={() => {
              setHover(null);
              setCursor(k);
            }}
          >
            {d.getDate()}
          </button>
        );
      })}
    </div>
  );

  return (
    <Popover x={beside?.x ?? anchor.left} y={beside?.y ?? anchor.bottom + 6} anchorBottom={anchor.top} onClose={onClose} width={navigate ? 328 : 286} className={cx('datepicker', navigate && 'journal-calendar')}>
      <div
        ref={body}
        className="dp-body"
        role="dialog"
        aria-label={title ?? 'Pick a date'}
        onKeyDown={(e) => {
          const inGrid = e.target instanceof Element && !!e.target.closest('.dp-grid');
          if ((navigate || inGrid) && e.target !== input.current && e.target !== timeInput.current && steps[e.key]) {
            e.preventDefault();
            e.stopPropagation();
            // Keep keyboard focus on the day, including across a month boundary.
            flushSync(() => step(steps[e.key]));
            activeDay.current?.focus();
          }
          if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), onClose());
        }}
      >
        {(title || current) && (
          <div className="dp-top">
            {title && <div className="dp-title">{title}</div>}
            {current && (
              <div className="dp-value">
                {formatDate(current.date, { weekday: true, relative: false })}
                {current.time ? ' ' + current.time : ''}
                <span className="muted"> · {relativeDay(current.date)}</span>
              </div>
            )}
          </div>
        )}
        <input
          ref={input}
          className="input dp-input"
          aria-label={navigate ? 'Enter a date or use arrow keys to preview' : 'Enter a date'}
          placeholder={showTime ? 'tomorrow, fri 3pm, aug 13…' : 'tomorrow, fri, aug 13…'}
          value={q}
          onChange={(e) => {
            if (navigate) setHover(null);
            setQ(e.target.value);
          }}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              if (typed) pick(typed.date, typed.time);
              else if (!q.trim()) pick(shown);
            } else if (!q && steps[e.key]) {
              e.preventDefault();
              step(steps[e.key]);
            }
          }}
        />
        <div className="dp-preview">
          {q.trim() ? (
            typed ? (
              <>→ {at(typed.date, null)}{typed.to !== typed.date ? ` – ${formatDate(typed.to)}` : ''}{showTime && typed.time ? ` at ${typed.time}` : ''}</>
            ) : (
              <span className="muted">Not a date yet…</span>
            )
          ) : timeChanged ? (
            <>→ {at(cursor, time)}{time ? '' : ', no time'}</>
          ) : (
            <span className="muted">or pick a day<span className="kbd-hint">{navigate ? ' · arrows to preview, Enter to open' : ' · arrows + Enter'}</span></span>
          )}
        </div>
        <div className="dp-quick">
          {quick.map(({ label, date }) => (
            <button key={label} className={cx('btn small', date === set?.date && 'on')} title={formatDate(date, { weekday: true, relative: false })} onClick={() => pick(date)}>{label}</button>
          ))}
        </div>
        <div className="dp-head">
          <button className="icon-btn" onClick={() => changeMonth(-1)} aria-label="Previous month"><i aria-hidden="true" className="ti ti-chevron-left" /></button>
          <span>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
          <button className="icon-btn" onClick={() => changeMonth(1)} aria-label="Next month"><i aria-hidden="true" className="ti ti-chevron-right" /></button>
        </div>
        {navigate ? (
          <JournalCalendar days={days} shown={shown} step={step} open={pick}>{grid}</JournalCalendar>
        ) : grid()}
        {showTime && (
          <div className="dp-time">
            {timeOpen ? (
              <div className="dp-time-field">
                <button className="icon-btn dp-time-pick" title="Choose a time" aria-label="Choose a time" onClick={() => toTime(true)}><i aria-hidden="true" className="ti ti-clock" /></button>
                <input
                  ref={timeInput}
                  type="time"
                  className="input dp-time-input"
                  aria-label="Time"
                  value={timeText}
                  onChange={(e) => setTimeText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && timeChanged) (e.preventDefault(), pick(cursor));
                  }}
                />
                <button className="icon-btn" title="Remove time" aria-label="Remove time" onClick={removeTime}><i aria-hidden="true" className="ti ti-x" /></button>
                <button className="btn small primary dp-time-set" disabled={!timeChanged} onClick={() => pick(cursor)}>Set</button>
              </div>
            ) : (
              <button ref={addTime} className="menu-item dp-add-time" onClick={openTime}>
                <i aria-hidden="true" className="ti ti-clock" /> Add time
              </button>
            )}
          </div>
        )}
        {allowClear && set && (
          <button className="menu-item dp-clear" onClick={() => (onPick(null), onClose())}>
            <i aria-hidden="true" className="ti ti-x" /> Remove date
          </button>
        )}
      </div>
    </Popover>
  );
}

// ---------- global host: openDatePicker() from anywhere ----------

interface PickerReq extends PickerOptions {
  anchor: DOMRect;
  /** the picker has closed, with a date picked or not (the line being edited takes its caret back) */
  onClose?: () => void;
}

const pickerState = new Observable<PickerReq | null>(null);

export function openDatePicker(r: PickerReq) {
  pickerState.set(r);
}

export function DatePickerHost() {
  const r = useObservable(pickerState);
  if (!r) return null;
  return <DatePicker {...r} onClose={() => (pickerState.set(null), r.onClose?.())} />;
}

/** the markdown token for a date (optionally with a time) */
export const dateToken = (d: PickedDate) => `@${d.date}${d.time ? 'T' + d.time : ''}`;
