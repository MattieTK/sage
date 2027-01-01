import { useLayoutEffect, useRef, useState } from 'react';
import { watchScroll } from './scroll';
import { plan } from './sample';
import { candidates } from './poll';

const steps = [
  { name: 'Read the notes', tool: 'get_page', icon: 'notebook' },
  { name: 'Create a project', tool: 'create_page', icon: 'folder-plus' },
  { name: 'Format the page', tool: 'update_block', icon: 'heading' },
  { name: 'Add a to-do list', tool: 'insert_markdown', icon: 'square-check' },
  { name: 'Write an artifact', tool: 'create_artifact', icon: 'app-window' },
];

export function AgentProject({ tryPlan }: { tryPlan: () => void }) {
  const card = useRef<HTMLDivElement>(null);
  const [position, advance] = useState(steps.length - 1);
  const [manual, select] = useState<number | null>(null);
  const step = manual ?? position;
  useLayoutEffect(() => {
    if (manual !== null) return;
    const page = card.current!;
    return watchScroll(page, (viewport, reduced) => {
      if (reduced || !viewport.height) return advance(steps.length - 1);
      const top = (page.getBoundingClientRect().top - viewport.top) / viewport.height;
      const index = Math.floor((.81 - top) / .14);
      advance(Math.max(0, Math.min(steps.length - 1, index)));
    });
  }, [manual]);
  const [cli, setCli] = useState(false);
  const selected = steps[step];
  const origin = typeof __SAGE_HOSTED__ !== 'undefined' && __SAGE_HOSTED__ ? 'https://sage.tk.gg' : location.origin;
  return <section className="hm-block hm-project" id="agent-example">
    <div className="hm-narrative">
      <h2>Put your agent <em>to work in Sage.</em></h2>
      <p>Connect Claude or any other agent through MCP or the Sage CLI. Let it read, or let it turn notes into projects, tasks and small apps. Every edit carries its name, so you can check it and undo it.</p>
      <div className="hm-operations" role="group" aria-label="Explore the steps in a sample agent run">
        {steps.map(({ name, icon }, i) => <button key={name} aria-pressed={step === i} onClick={() => select(i)}>
          <i aria-hidden="true" className={'ti ti-' + icon} />{name}
          <i aria-hidden="true" className="ti ti-arrow-right" />
        </button>)}
      </div>
    </div>
    <div className="hm-run">
      <div className="hm-request">“Turn my workshop notes into a project with a checklist and a poll to choose a host.”</div>
      <div className="hm-run-card" ref={card}>
        <div className="hm-run-tools">
          <div role="group" aria-label="Agent interface">
            <button aria-pressed={!cli} onClick={() => setCli(false)}>MCP</button>
            <button aria-pressed={cli} onClick={() => setCli(true)}>CLI</button>
          </div>
          <code>{cli ? 'sage call ' : ''}{selected.tool}</code>
        </div>
        <div className="hm-output" aria-live={manual === null ? 'off' : 'polite'} aria-atomic="true">
          <div>
            <small><i aria-hidden="true" className="ti ti-folder" /> {step ? 'Projects' : 'Notes'} / {step ? plan.title : 'Workshop notes'}</small>
            {step === 0 ? <>
              <strong>Before the session</strong>
              <p>Check the guest list on <u>Workshop</u>.</p>
              <p>Share the <u>Welcome pack</u>.</p>
              <strong>What worked last time</strong>
              <p>Small groups made it easier to speak up.</p>
            </> : <>
              <div className="hm-run-title">{plan.title} <span>Planned</span></div>
              {step === 1 ? <p>Before the session</p> : <strong>Before the session</strong>}
              {step >= 3 && [...plan.preparation, plan.hostTask].map(task => <div className="hm-run-task" key={task}><i className="ti ti-square" aria-hidden="true" />{task}</div>)}
              <p>From <u>Workshop notes</u></p>
              {step === 4 && <div className="hm-mini-poll">
                <b><i className="ti ti-app-window" aria-hidden="true" /> Discussion host poll</b>
                <div>{candidates.map(name => <span key={name}>{name} · 1</span>)}</div>
              </div>}
            </>}
          </div>
        </div>
        <button className="hm-primary" onClick={tryPlan}>Try in Team notebook <i className="ti ti-arrow-up-right" aria-hidden="true" /></button>
        <small>Runs all five steps in the sample only. No sign-in needed.</small>
      </div>
    </div>
    <div className="hm-connect">
      <span>{cli ? 'Pair the Sage CLI with your workspace' : 'Add Sage as a remote MCP server'}</span>
      <code>{cli ? 'sage connect ' + origin : origin + '/mcp'}</code>
    </div>
  </section>;
}
