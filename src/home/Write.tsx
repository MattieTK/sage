import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Inline } from '../../shared/inline';
import { formatDate, journalTitle, todayIso } from '../../shared/dates';
import { readLine, toggle, type Part } from './line';

const icon = (name: string) => <i aria-hidden="true" className={'ti ti-' + name} />;
const example = '[] Book the studio @friday for the [[Workshop]] #planning';
const start = '[] Book the studio'.length;

const parts: { part: Part; code: string; name: string }[] = [
  { part: 'task', code: '[]', name: 'makes a task' },
  { part: 'date', code: '@friday', name: 'gives it a day' },
  { part: 'page', code: '[[Workshop]]', name: 'links a page' },
  { part: 'tag', code: '#planning', name: 'tags it' },
];

export function Words({ nodes }: { nodes: Inline[] }): ReactNode {
  return nodes.map((n, i) => {
    switch (n.t) {
      case 'text': return n.v;
      case 'bold': return <strong key={i}><Words nodes={n.c} /></strong>;
      case 'italic': return <em key={i}><Words nodes={n.c} /></em>;
      case 'strike': return <s key={i}><Words nodes={n.c} /></s>;
      case 'mark': return <mark key={i}><Words nodes={n.c} /></mark>;
      case 'code': return <code key={i}>{n.v}</code>;
      case 'page': return <b key={i}>{n.alias ?? n.title}</b>;
      case 'tag': return <span className="hm-tag" key={i}>#{n.v}</span>;
      case 'date': return <span className="hm-date" key={i}>{icon('calendar')}{formatDate(n.v, { weekday: true })}{n.time && ' ' + n.time}</span>;
      case 'mention': return <b key={i}>@{n.v}</b>;
      case 'link': return <b key={i}>{n.label}</b>;
      default: return null;
    }
  });
}

// One line, shown everywhere the app would show it. The parser is Sage's own.
export function Write({ keep, busy }: { keep?: (markdown: string) => void; busy: boolean }) {
  const section = useRef<HTMLElement>(null);
  const [text, setText] = useState(example);
  const [done, setDone] = useState(false);
  const [typing, setTyping] = useState(false);
  const touched = useRef(false);
  const line = readLine(text);
  const change = (value: string) => { touched.current = true; setTyping(false); setText(value); };

  // The example types itself once, the first time it's in view. Touching anything leaves the line alone.
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let timer: ReturnType<typeof setTimeout>;
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      seen.disconnect();
      if (touched.current) return;
      let n = start;
      setTyping(true);
      const type = () => {
        if (touched.current) return;
        setText(example.slice(0, n));
        if (n++ < example.length) timer = setTimeout(type, example[n - 2] === ' ' ? 150 : 48);
        else setTyping(false);
      };
      type();
    }, { threshold: .35 });
    seen.observe(section.current!.querySelector('.hm-places')!);
    return () => { seen.disconnect(); clearTimeout(timer); };
  }, []);

  const row = <>
    {line.task ? <button className="hm-box" role="checkbox" aria-checked={done} aria-label="Done" onClick={() => setDone(!done)}>{icon(done ? 'square-check-filled' : 'square')}</button>
      : <span className="hm-dot" aria-hidden="true" />}
    <span className={line.task && done ? 'hm-done' : undefined}>{line.markdown ? <Words nodes={line.nodes} /> : <em>Your line</em>}</span>
  </>;
  const places = [
    { key: 'journal', on: true, icon: 'book-2', name: 'Journal', where: journalTitle(todayIso()), hint: '' },
    { key: 'tasks', on: line.task, icon: 'square-check', name: 'Tasks', where: line.date ? formatDate(line.date, { weekday: true }) : 'No date', hint: 'Start the line with [] and it’s on your task list.' },
    { key: 'page', on: !!line.page, icon: 'file-text', name: line.page ?? 'A page', where: 'Linked from your journal', hint: 'Put [[ ]] around a name to link the line to a page.' },
    { key: 'tag', on: !!line.tag, icon: 'hash', name: line.tag ?? 'A tag', where: 'Everything with this tag', hint: 'Add a #tag to collect lines from any page.' },
  ];
  return <section className="hm-panel-wrap" id="write" ref={section}>
    <div className="hm-panel hm-write">
      <div className="hm-panel-head">
        <h2>Write it once. <em>Find it anywhere.</em></h2>
        <p>There’s no form to fill in and nowhere to file it. Type a line and Sage puts it where you’ll look for it. Try your own.</p>
      </div>
      <label className="hm-line">
        <span>Your line</span>
        <input value={text} onChange={e => change(e.target.value)} onFocus={() => { touched.current = true; if (typing) change(example); }}
          spellCheck={false} autoComplete="off" autoCapitalize="sentences" enterKeyHint="done" maxLength={160} />
      </label>
      <div className="hm-parts" role="group" aria-label="Add to the line">
        {parts.map(({ part, code, name }) => <button key={part} aria-pressed={part === 'task' ? line.task : !!line[part]} onClick={() => change(toggle(text, part))}>
          <code>{code}</code><span>{name}</span>
        </button>)}
      </div>
      <ul className="hm-places">
        {places.map(p => <li key={p.key} data-on={p.on || undefined}>
          <div className="hm-place">{icon(p.icon)}<strong>{p.name}</strong>{p.on && <small>{p.where}</small>}</div>
          {p.on ? <div className="hm-row">{row}</div> : <p>{p.hint}</p>}
        </li>)}
      </ul>
      {keep && <div className="hm-keep">
        <button className="hm-primary" disabled={busy || !line.markdown} onClick={() => keep(line.markdown)}>Keep this line {icon('arrow-right')}</button>
        <span>It’ll be in today’s journal, in a workspace stored in this browser. You don’t need an account.</span>
      </div>}
    </div>
  </section>;
}
