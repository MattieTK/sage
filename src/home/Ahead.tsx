import { useLayoutEffect, useRef, useState } from 'react';
import { trip } from './sample';
import { watchScroll } from './scroll';
import { tram } from './tram';

const icon = (name: string) => <i aria-hidden="true" className={'ti ti-' + name} />;
const times = [['Evening', 'sunset-2'], ['Overnight', 'moon'], ['Morning', 'sun']];
const agent = [
  { status: 'Scheduled', text: 'Check what I’m planning against everything else I’ve written down.', note: ['clock', 'Every night at 02:00'] },
  { status: 'Working', text: 'Comparing dates with your other notes…', note: ['link', 'Reading ' + trip.source] },
  { status: 'Comment', text: trip.comment('28\u00a0August'), note: ['square-check', 'Added to ' + trip.page] },
];

// Two pages nobody would think to open together. A night passes as they scroll up the screen, or when a time is
// pressed, and the agent puts one date beside the other.
export function Ahead({ tryIt }: { tryIt: () => void }) {
  const pages = useRef<HTMLDivElement>(null);
  const [passed, setPassed] = useState(times.length - 1);
  const [picked, pick] = useState<number | null>(null);
  const time = picked ?? passed;
  useLayoutEffect(() => {
    if (picked !== null) return;
    const node = pages.current!;
    return watchScroll(node, (viewport, reduced) => {
      if (reduced || !viewport.height) return setPassed(times.length - 1);
      const top = (node.getBoundingClientRect().top - viewport.top) / viewport.height;
      setPassed(top > .64 ? 0 : top > .4 ? 1 : 2);
    });
  }, [picked]);
  const { status, text, note } = agent[time];
  return <section id="ahead" className="hm-panel-wrap">
    <div className="hm-panel hm-ahead" data-time={time}>
      <div className="hm-panel-head">
        <h2>A notebook that <em>looks ahead.</em></h2>
        <p>Your flights are on one page. Your passport’s on another, and you haven’t opened it in two years. An agent that reads your notes overnight sees both.</p>
        <div className="hm-parts" role="group" aria-label="Time of day">
          {times.map(([name, symbol], n) => <button key={name} aria-pressed={time === n} onClick={() => pick(n)}>{icon(symbol)}{name}</button>)}
        </div>
      </div>
      <div className="hm-ahead-pages" ref={pages}>
        <article className="hm-trip">
          <span className="hm-tram" aria-hidden="true" dangerouslySetInnerHTML={{ __html: tram }} />
          <h3>Lisbon with Jo</h3>
          <ul>
            <li><span className="hm-dot" /><span>Flying out on <mark>4 September</mark></span></li>
            <li>{icon('square-check-filled')}<s>Book the flights</s></li>
            <li>{icon('square')}Find a flat near the river</li>
            <li className="hm-added">{icon('square')}<span>{trip.task} <span className="hm-date">{icon('calendar')}Fri 12 June</span></span>{icon('sparkles')}</li>
          </ul>
        </article>
        <div className="hm-between" aria-hidden="true">{icon('sparkles')}</div>
        <article className="hm-household">
          <h3>{icon('home')} {trip.source} <small>May 2024</small></h3>
          <ul>
            <li><span className="hm-dot" /><span>Passport runs out <mark>28 August</mark></span></li>
            <li><span className="hm-dot" />Spare keys are with Sam</li>
          </ul>
        </article>
        <div className="hm-nightly" aria-live={picked === null ? 'off' : 'polite'} aria-atomic="true">
          <strong>{icon('sparkles')} {trip.agent} <small>{status}</small></strong>
          <p key={time}>{text}</p>
          <small>{icon(note[0])} {note[1]}</small>
        </div>
      </div>
      <div className="hm-keep">
        <button className="hm-primary" onClick={tryIt}>Open it in the notebook {icon('arrow-up-right')}</button>
        <a className="hm-link" href="/guides/schedule-an-agent">Give an agent a nightly job</a>
      </div>
    </div>
  </section>;
}
