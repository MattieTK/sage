import { useEffect, useRef, useState, type ReactNode } from 'react';
import { watchScroll } from './scroll';
import { meeting } from './sample';
import { sageArt } from '../ui/plant/sageArt';
import { Valley } from './Valley';

const steps = ['Your notes', 'Overnight', 'Next time'];
const icon = (name: string) => <i className={'ti ti-' + name} aria-hidden="true" />;
// Two weeks of writing in the journal, and the plant beside it has grown.
const plants = [sageArt(52, 90, false), sageArt(88, 96, false)];
const agent = [
  { status: 'Scheduled', text: 'Before I meet someone, read our past notes and tell me what to bring up.', note: <>{icon('clock')} Every night at 02:00</> },
  { status: 'Working', text: 'Reading your last three one-to-ones…', note: <>{icon('link')} Found something from 8 June</> },
  { status: 'Comment', text: meeting.comment('On 8 June') },
];

function Day({ title, plant, turned, children }: { title: string; plant: string; turned?: 'past' | 'next'; children: ReactNode }) {
  return <div className="hm-paper" data-turned={turned}>
    <div className="hm-crumb">{icon('book-2')}Journal {icon('chevron-right')} Monday {icon('dots')}</div>
    <div className="hm-plant" dangerouslySetInnerHTML={{ __html: plant }} />
    <div className="hm-journal-title">{title}</div>
    <div className="hm-lines">{children}</div>
  </div>;
}

// Something Maya said is buried in one day's notes. An agent finds it the night before you next meet, and leaves
// a comment beside the meeting. The earlier day stays in view behind the later one.
// All positioning belongs to the homepage scroller. Never intercept wheel, touch or keyboard input.
export function Story({ children, tryIt }: { children: ReactNode; tryIt: () => void }) {
  const rail = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [manual, setManual] = useState(false);
  useEffect(() => {
    const track = rail.current!;
    const scene = stage.current!;
    return watchScroll(track, (viewport, reduced) => {
      const distance = track.offsetHeight - scene.offsetHeight;
      const simple = reduced || distance <= 0;
      setManual(simple);
      if (simple) {
        scene.style.removeProperty('--travel');
        return;
      }
      const progress = (viewport.top - track.getBoundingClientRect().top) / distance;
      const t = Math.max(0, Math.min(1, progress));
      scene.style.setProperty('--travel', String(t));
      setStep(t < .22 ? 0 : t < .68 ? 1 : 2);
    });
  }, []);
  function show(n: number) {
    const track = rail.current!;
    const scroller = track.closest<HTMLElement>('.hm')!;
    const distance = track.offsetHeight - stage.current!.offsetHeight;
    if (manual || distance <= 0) {
      setStep(n);
      if (track.getBoundingClientRect().top < scroller.getBoundingClientRect().top) {
        track.scrollIntoView({ block: 'start' });
      }
      return;
    }
    const top = scroller.scrollTop + track.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    scroller.scrollTo({ top: top + distance * [0, .45, .9][n], behavior: 'smooth' });
  }
  const { status, text, note } = agent[step];
  return <section className="hm-story" ref={rail} aria-label="Before you meet again">
    <div ref={stage} className="hm-scene" data-step={step}>
      <Valley />
      <div className="hm-sky" aria-hidden="true"><i className="ti ti-moon" /></div>
      <div className="hm-spread">
        <div className="hm-copy" aria-live="polite" aria-atomic="true">
          <div hidden={step !== 0}>
            <h1>A notebook <br />for you and <br /><em>your agents.</em></h1>
            <p>An outliner for your notes, tasks and daily journal. It works offline, and your agents can bring things back up when you need them.</p>
            {children}
          </div>
          <div hidden={step !== 1}>
            <span className="hm-time">{icon('moon')} Two weeks later · 02:00</span>
            <h2>What did Maya <br /><em>ask for?</em></h2>
            <p>You’re meeting again in the morning. You wrote it down last time, but it never became a task.</p>
            <p>While you sleep, your agent reads back through your notes about Maya.</p>
          </div>
          <div hidden={step !== 2}>
            <span className="hm-time">{icon('sun')} 10:30 · Monday</span>
            <h2>You <br /><em>remembered.</em></h2>
            <p>A comment was waiting beside the meeting when you opened your journal. It said what Maya wanted, and when.</p>
            <p>You brought it up. Maya’s running the July workshop.</p>
          </div>
        </div>
        <div className="hm-pages" aria-hidden="true">
          <Day title="Monday, 8 June" plant={plants[0]} turned={step ? 'past' : undefined}>
            <div>{icon('point')}<span>10:00 · One-to-one with <b>Maya</b></span></div>
            <div>{icon('point')}Twelve people came to the workshop</div>
            <div>{icon('point')}<mark>{meeting.asked}</mark></div>
            <div>{icon('square-check-filled')}<s>Send the feedback survey</s></div>
          </Day>
          <Day title="Monday, 22 June" plant={plants[1]} turned={step ? undefined : 'next'}>
            <div>{icon('point')}<span>10:00 · One-to-one with <b>Maya</b></span></div>
            <div>{step < 2 ? <>{icon('square')}Dates for July</> : <>{icon('square-check-filled')}<s>Dates for July</s></>}</div>
            {step === 2 && <div className="hm-new">{icon('point')}<mark>Maya’s running July’s workshop</mark></div>}
          </Day>
          <div className="hm-find">
            <strong>{icon('book-2')} Monday, 8 June</strong>
            <div><mark>{meeting.asked}</mark></div>
          </div>
          <svg className="hm-ink" viewBox="0 0 110 124" fill="none">
            <path d="M13 6 C124 14 93 101 49 107 M62 91 L46 107 L66 115" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" pathLength="1" />
          </svg>
          <div className="hm-agent">
            <div className="hm-byline">{icon('sparkles')} {meeting.agent} <small>{status}</small></div>
            <div key={step}>{text}</div>
            {note ? <small>{note}</small> : <div className="hm-said"><b>You</b> Asked. It’s a yes!</div>}
          </div>
        </div>
        <div className="hm-track">
          <div role="group" aria-label="Story chapters">{steps.map((label, n) =>
            <button key={label} aria-label={label} aria-pressed={step === n} onClick={() => show(n)} />)}</div>
          <button className="hm-next" onClick={() => step === 2 ? tryIt() : show(step + 1)}>
            {['See how it works', 'See how it went', 'Read the comment'][step]} {icon('arrow-down')}
          </button>
        </div>
      </div>
    </div>
  </section>;
}
