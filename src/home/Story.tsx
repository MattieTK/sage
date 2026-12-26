import { useEffect, useRef, useState, type ReactNode } from 'react';
import { watchScroll } from './scroll';
import { booking } from './sample';
import { sageArt } from '../ui/plant/sageArt';
import { ValleyCover } from '../ui/views/ValleyCover';

// The hosted site can supply its own landscape. Source installs use the built-in artwork.
const landscape = import.meta.glob<string>('./valley.webp', { eager: true, query: '?url', import: 'default' })['./valley.webp'];
const plant = sageArt(88, 96, false);
const steps = ['Journal', 'Overnight', 'Review'];

// One journal line stays in view as the agent finds the linked page and leaves a suggestion.
// All positioning belongs to the homepage scroller. Never intercept wheel, touch or keyboard input.
export function Story({ children, trySuggestion }: { children: ReactNode; trySuggestion: () => void }) {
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
  return <section className="hm-story" ref={rail} aria-label="A day with Sage">
    <div ref={stage} className="hm-scene" data-step={step}>
      <div className="hm-valley" aria-hidden="true" style={landscape ? { backgroundImage: `url("${landscape}")` } : undefined}>
        {!landscape && <ValleyCover />}
      </div>
      <div className="hm-sky" aria-hidden="true"><i className="ti ti-moon" /></div>
      <div className="hm-spread">
        <div className="hm-copy" aria-live="polite" aria-atomic="true">
          <div hidden={step !== 0}>
            <h1>A notebook <br />for you and <br /><em>your agents.</em></h1>
            <p>Write notes and plan your day, even offline. Link a task to a project and let an agent follow up.</p>
            {children}
          </div>
          <div hidden={step !== 1}>
            <span className="hm-time"><i className="ti ti-moon" aria-hidden="true" /> 02:00 · Tuesday</span>
            <h2>Your laptop <br /><em>can sleep.</em></h2>
            <p>You jotted down a task to book eight seats for a workshop. Overnight, your workspace agent checks the linked notes.</p>
            <p>Maya updated the guest list. Twelve people are coming.</p>
          </div>
          <div hidden={step !== 2}>
            <span className="hm-time"><i className="ti ti-sun" aria-hidden="true" /> 08:00 · Tuesday</span>
            <h2>Room for <br /><em>everyone.</em></h2>
            <p>Before you book, there’s a suggestion beside the task. Four more seats will cover the new guests.</p>
            <p>You can accept the edit, ask a question or leave your note as it was.</p>
          </div>
        </div>
        <div className="hm-pages" aria-hidden="true">
          <div className="hm-paper">
            <div className="hm-crumb"><i className="ti ti-book-2" />Journal <i className="ti ti-chevron-right" /> Monday <i className="ti ti-dots" /></div>
            <div className="hm-plant" dangerouslySetInnerHTML={{ __html: plant }} />
            <div className="hm-journal-title">Monday, 8 June</div>
            <div className="hm-lines">
              <div><i className="ti ti-point" /> Weekly plans with Maya</div>
              <div><i className="ti ti-square-check-filled" /><s>Send the invitations</s></div>
              <div><i className="ti ti-square" /><span>Book <mark>{booking.original}</mark> for the <b>{booking.page}</b></span></div>
              <div><i className="ti ti-square" />Pick a discussion host</div>
            </div>
          </div>
          <div className="hm-find">
            <strong><i className="ti ti-users" /> {booking.page}</strong>
            <div><mark>12 people</mark> confirmed.</div>
          </div>
          <svg className="hm-ink" viewBox="0 0 110 124" fill="none">
            <path d="M13 6 C124 14 93 101 49 107 M62 91 L46 107 L66 115" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" pathLength="1" />
          </svg>
          <div className="hm-agent">
            <div className="hm-byline"><i className="ti ti-sparkles" /> {booking.agent} <small>{['Scheduled', 'Working', 'Suggestion'][step]}</small></div>
            {step === 0 && <><div>Check my tasks against the latest project notes.</div><small><i className="ti ti-clock" /> Every night at 02:00</small></>}
            {step === 1 && <><div>Checking the guest list…</div><small><i className="ti ti-link" /> Reading {booking.page}</small></>}
            {step === 2 && <><div>{booking.comment}</div>
              <div className="hm-diff"><del>{booking.original}</del> <ins>{booking.suggested}</ins></div></>}
          </div>
        </div>
        <div className="hm-track">
          <div role="group" aria-label="Story chapters">{steps.map((label, n) =>
            <button key={label} aria-label={label} aria-pressed={step === n} onClick={() => show(n)} />)}</div>
          <button className="hm-next" onClick={() => step === 2 ? trySuggestion() : show(step + 1)}>
            {['See how it works', 'See what it found', 'Try the suggestion'][step]} <i className="ti ti-arrow-down" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  </section>;
}
