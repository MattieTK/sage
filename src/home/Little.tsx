import { useState, type ReactNode } from 'react';
import { buildScope, formatCalc } from '../../shared/calc';

const icon = (name: string) => <i aria-hidden="true" className={'ti ti-' + name} />;

function Tile({ name, title, children, more, href }: { name: string; title: string; children: ReactNode; more: string; href: string }) {
  return <article className={'hm-tile hm-' + name}>
    <h3>{title}</h3>
    {children}
    <a href={href}>{more} {icon('arrow-right')}</a>
  </article>;
}

const versions = [
  { by: 'You', at: 'Monday, 09:12', lines: ['Invite twelve people'] },
  { by: 'You', at: 'Monday, 09:20', lines: ['Invite twelve people', 'Book the studio'] },
  { by: 'Planning agent', at: 'Tuesday, 02:00', lines: ['Invite twelve people', 'Book the studio', 'Order lunch for twelve'] },
  { by: 'Maya', at: 'Tuesday, 10:41', lines: ['Invite twelve people', 'Book the studio from 10 am', 'Order lunch for twelve'] },
  { by: 'You', at: 'Today, 08:05', lines: ['Invite fifteen people', 'Book the studio from 10 am', 'Order lunch for fifteen'] },
];
function History() {
  const [at, setAt] = useState(2);
  const [live, setLive] = useState(versions.length - 1);
  const { by, at: when, lines } = versions[at];
  const previous = at ? versions[at - 1].lines : [];
  return <Tile name="past" title="Go back to how it was" more="How agents’ edits are marked" href="/features/agents">
    <p>Pages keep their history, with the name of the person or agent behind each change. Drag to read an earlier version.</p>
    <div className="hm-old">
      <label><span className="hm-sr">Version</span><input type="range" min={0} max={versions.length - 1} value={at}
        aria-valuetext={`${when}, ${by}`} onChange={e => setAt(Number(e.target.value))} /></label>
      <div className="hm-old-by">{icon(by === 'Planning agent' ? 'sparkles' : 'user')}<strong>{by}</strong><span>{when}</span>
        {at === live ? <small>{live === versions.length - 1 ? 'Now' : 'Restored'}</small> : <button onClick={() => setLive(at)}>Restore</button>}</div>
      <ul>{lines.map((l, i) => <li key={i} className={previous.includes(l) ? undefined : 'new'}>{l}</li>)}</ul>
    </div>
  </Tile>;
}

const spoken = ['The studio has a projector', 'Ask Jo about chairs', 'Bring name labels', 'Take a photo of the plan'];
function Offline() {
  const [online, setOnline] = useState(false);
  const [lines, setLines] = useState([{ text: 'Ideas from the train', synced: true }, { text: 'Try a shorter introduction', synced: false }]);
  const waiting = lines.filter(l => !l.synced).length;
  return <Tile name="offline" title="Write on the train" more="How offline works" href="/features/offline">
    <button className="hm-switch" role="switch" aria-checked={online} onClick={() => {
      setOnline(!online);
      if (!online) setLines(lines.map(l => ({ ...l, synced: true })));
    }}><i aria-hidden="true" />Wi-Fi</button>
    <ul>{lines.map((l, i) => <li key={i}>{l.text}{icon(l.synced ? 'cloud-check' : 'device-mobile')}<span className="hm-sr">{l.synced ? 'synced' : 'on this device'}</span></li>)}</ul>
    <div className="hm-tile-foot" aria-live="polite">{online ? 'Everything is synced.' : waiting === 1 ? '1 line saved on this device.' : waiting + ' lines saved on this device.'}
      {lines.length < 6 && <button onClick={() => setLines([...lines, { text: spoken[lines.length - 2], synced: online }])}>{icon('plus')} Add a line</button>}</div>
  </Tile>;
}

function Sums() {
  const [people, setPeople] = useState(12);
  const [lunch, setLunch] = useState(8);
  const scope = buildScope([`\`people = ${people}\``, `\`lunch = ${lunch}\``]);
  const step = (name: string, value: number, set: (n: number) => void) => <div>
    <code>{name} = {value}</code>
    <button aria-label={`Fewer: ${name}`} disabled={value <= 1} onClick={() => set(value - 1)}>{icon('minus')}</button>
    <button aria-label={`More: ${name}`} disabled={value >= 40} onClick={() => set(value + 1)}>{icon('plus')}</button>
  </div>;
  return <Tile name="sums" title="Do the sum in the note" more="What a line can hold" href="/features/outliner">
    <div className="hm-sheet">
      {step('people', people, setPeople)}
      {step('lunch', lunch, setLunch)}
      <div aria-live="polite"><code>people * lunch =</code> <output>{formatCalc(scope.eval('people * lunch'), scope.size)}</output></div>
    </div>
    <p>Name a number once. Change it and every sum that uses it changes too.</p>
  </Tile>;
}

const tasks = [
  { text: 'Book the studio', page: 'Journal', tag: true, late: true },
  { text: 'Send the reading list', page: 'Reading group', tag: false, late: true },
  { text: 'Choose a discussion host', page: 'Workshop', tag: true, late: false },
];
const queries = [
  { q: '@todo', test: () => true },
  { q: '@todo @overdue', test: (t: typeof tasks[number]) => t.late },
  { q: '@todo #planning', test: (t: typeof tasks[number]) => t.tag },
];
function Lists() {
  const [query, setQuery] = useState(queries[0]);
  const [ticked, setTicked] = useState<string[]>([]);
  const found = tasks.filter(t => query.test(t) && !ticked.includes(t.text));
  return <Tile name="lists" title="Lists that fill themselves" more="Search terms to copy" href="/guides/search">
    <div className="hm-queries" role="group" aria-label="Choose a live query">{queries.map(x => <button key={x.q} aria-pressed={x === query} onClick={() => setQuery(x)}><code>{x.q}</code></button>)}</div>
    <ul aria-live="polite">{found.map(t => <li key={t.text}><button className="hm-box" role="checkbox" aria-checked={false} aria-label={t.text} onClick={() => setTicked([...ticked, t.text])}>{icon('square')}</button>
      <span>{t.text}<small>{t.page}</small></span></li>)}
      {!found.length && <li className="hm-none"><span>Nothing left here.</span><button onClick={() => setTicked([])}>Start again</button></li>}</ul>
  </Tile>;
}

const slides = [
  { title: 'Workshop plan', lines: ['Twelve people, one studio'] },
  { title: 'Before the session', lines: ['Check the guest list', 'Share the welcome pack'] },
  { title: 'On the day', lines: ['Three groups of four', 'Ten minutes for questions'] },
];
function Slides() {
  const [at, setAt] = useState(0);
  const slide = slides[at];
  return <Tile name="slides" title="Present the page you’re on" more="More about the outliner" href="/features/outliner">
    <div className="hm-slide" aria-live="polite"><div key={at}><strong>{slide.title}</strong>{slide.lines.map(l => <span key={l}>{l}</span>)}</div></div>
    <div className="hm-tile-foot"><button aria-label="Previous slide" disabled={!at} onClick={() => setAt(at - 1)}>{icon('arrow-left')}</button>
      <span>{at + 1} of {slides.length}</span>
      <button aria-label="Next slide" disabled={at === slides.length - 1} onClick={() => setAt(at + 1)}>{icon('arrow-right')}</button></div>
    <p>Headings become slides. There’s no second copy to keep up to date.</p>
  </Tile>;
}

export function Little() {
  return <section className="hm-little" id="little">
    <h2>Small things <em>you’ll use every day.</em></h2>
    <div className="hm-tiles"><History /><Offline /><Sums /><Lists /><Slides /></div>
  </section>;
}
