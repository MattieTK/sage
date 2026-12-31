import { useEffect, useRef, useState, useImperativeHandle, type Ref } from 'react';
import type { SampleAction } from './sample';

const examples = [
  { action: 'tasks', icon: 'square-check', name: 'Tasks', text: 'Tick off a task right where you wrote it. Give it a date and it also appears in your task list.' },
  { action: 'headings', icon: 'h-1', name: 'Headings', text: 'Fold a heading to put the details away. Move it and the notes nested underneath go with it.' },
  { action: 'properties', icon: 'adjustments-horizontal', name: 'Page properties', text: 'Change the Workshop page’s status, then open the board. Its card moves to the matching column.' },
  { action: 'artifact', icon: 'app-window', name: 'Artifacts', text: 'An entire interactive app can live in a block. Vote for a discussion host, then check the result on the board.' },
] as const;

export function Notebook({ ref }: { ref?: Ref<(action: SampleAction) => void> }) {
  const [version, reset] = useState(0);
  const [selected, select] = useState<SampleAction>('tasks');
  const frame = useRef<HTMLIFrameElement>(null);
  const loaded = useRef(false);
  const pending = useRef<SampleAction | null>(null);
  useEffect(() => {
    const ready = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.data !== 'sample-ready') return;
      loaded.current = true;
      if (pending.current) frame.current.contentWindow?.postMessage(pending.current, '*');
      pending.current = null;
    };
    window.addEventListener('message', ready);
    return () => window.removeEventListener('message', ready);
  }, []);
  // Sandboxed frames have an opaque origin. Only send fixed, public tour actions.
  const show = (action: SampleAction) => {
    select(action);
    if (loaded.current) frame.current?.contentWindow?.postMessage(action, '*');
    else pending.current = action;
  };
  useImperativeHandle(ref, () => action => {
    frame.current?.closest('.hm-demo')?.scrollIntoView({ block: 'center' });
    frame.current?.focus({ preventScroll: true });
    show(action);
  });
  const tip = examples.find(e => e.action === selected)?.text ?? ({
    plan: 'Try the new checklist, vote for a host or find Workshop plan on the board.',
    meeting: 'Read the agent’s comment beside your one-to-one. Follow its link to the day Maya said it, or leave a reply.',
    trip: 'The agent added the passport task and left a comment to say why. Open Household from the comment to check the date.',
    comment: 'Review the agent’s suggestion beside your booking. Accept it or leave a reply.',
  } as Partial<Record<SampleAction, string>>)[selected] ?? 'Explore the notebook. Reset at any time to get the original example back.';
  return <section id="product" aria-label="Interactive example workspace">
    <div className="hm-sample">
      <h2>Build a page, <em>block by block.</em></h2>
      <p>Sage is an outliner inspired by <strong>Logseq</strong>’s daily journals, <strong>Notion</strong>’s project boards and <strong>Obsidian</strong>’s linked notes. Try them together in the notebook below.</p>
      <div className="hm-examples" role="group" aria-label="Explore the sample notebook">
        {examples.map(example => <button key={example.action} onClick={() => show(example.action)} aria-pressed={example.action === selected}>
          <i aria-hidden="true" className={'ti ti-' + example.icon} />{example.name}
        </button>)}
      </div>
      <div className="hm-tip" aria-live="polite">{tip}</div>
    </div>
    <div className="hm-demo">
      <div className="hm-demo-bar">
        <strong>Team notebook</strong>
        <span>Resets on reload</span>
        <div className="hm-demo-links">
          <button onClick={() => show('comment')}><i aria-hidden="true" className="ti ti-message-circle" /> Agent comment</button>
          <button onClick={() => show('board')}><i aria-hidden="true" className="ti ti-layout-kanban" /> Board</button>
          <button onClick={() => show('search')}><i aria-hidden="true" className="ti ti-search" /> Tags</button>
          <button onClick={() => show('present')}><i aria-hidden="true" className="ti ti-presentation" /> Present</button>
        </div>
        <button onClick={() => { loaded.current = false; pending.current = null; select('tasks'); reset(version + 1); }}><i aria-hidden="true" className="ti ti-refresh" /> Reset</button>
      </div>
      <iframe ref={frame} key={version} title="Sage sample workspace" src="/demo" sandbox="allow-scripts" loading="lazy" />
    </div>
  </section>;
}
