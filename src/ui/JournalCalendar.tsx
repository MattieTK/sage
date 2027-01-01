import { useId, type ReactNode } from 'react';
import { formatDate, fromIso } from '../../shared/dates';
import { app } from '../client/app';
import { useData, useObservable } from '../client/observable';
import { dateLabel, mentionLabel } from './outliner/tokens';
import { journalEntry, type JournalEntry } from './journalEntry';
import './journalCalendar.css';

export const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });

interface Props {
  days: string[];
  shown: string;
  step: (by: number) => void;
  open: (date: string) => void;
  children: (entries: (JournalEntry | undefined)[]) => ReactNode;
}

/** Subscribed only while the journal picker is open. Moving the cursor within a month reuses its 42 lookups. */
export function JournalCalendar({ days, shown, step, open, children }: Props) {
  const store = app.store;
  const user = useObservable(app.sync, (s) => s.you?.id) ?? app.me.id;
  const previewId = useId();
  const entries = useData(store, () => days.map((day) => journalEntry(store, user, day, {
    date: dateLabel, mention: mentionLabel,
  })), [store, user, days]);
  const entry = entries[days.indexOf(shown)];
  const date = formatDate(shown, { weekday: true, relative: false });
  return (
    <>
      {children(entries)}
      <div className="journal-peek">
        <button className="icon-btn" aria-label="Preview previous day" onClick={() => step(-1)}>
          <i aria-hidden="true" className="ti ti-chevron-left" />
        </button>
        <div className="journal-peek-text">
          <span id={previewId} role="status" aria-atomic="true">
            <span className="journal-peek-heading">
              {entry && <i aria-hidden="true" className="ti ti-leaf" />}
              {date}
              {entry && <span> · {entry.lines} {entry.lines === 1 ? 'line' : 'lines'}</span>}
            </span>
            <span className={entry ? 'journal-excerpt' : 'journal-excerpt muted'} dir="auto">
              {entry?.first ?? 'Nothing written yet'}
            </span>
          </span>
          <button className="journal-peek-open" onClick={() => open(shown)}
            aria-label={`Open ${fullDate.format(fromIso(shown))}`} aria-describedby={previewId} />
        </div>
        <button className="icon-btn" aria-label="Preview next day" onClick={() => step(1)}>
          <i aria-hidden="true" className="ti ti-chevron-right" />
        </button>
      </div>
    </>
  );
}
