import { useState } from 'react';

const icon = (name: string) => <i aria-hidden="true" className={'ti ti-' + name} />;

const sources = [
  { id: 'guests', name: 'Workshop', detail: '12 people confirmed.', icon: 'users' },
  { id: 'notes', name: 'Workshop notes', detail: 'Small groups made it easier to speak up.', icon: 'notebook' },
  { id: 'feedback', name: 'Feedback', detail: 'Keep ten minutes for questions.', icon: 'messages' },
] as const;

// Let visitors try all eight combinations without sending anything to a model.
function exampleAnswer({ guests, notes, feedback }: Record<typeof sources[number]['id'], boolean>) {
  if (!guests && !notes) return feedback
    ? 'Leave ten minutes for questions. What worked well last time?'
    : 'How many people are coming, and what worked last time?';
  const plan = guests && notes ? 'Try three groups of four.'
    : guests ? 'Set up for twelve people.' : 'Start with small groups.';
  if (feedback) return plan + ' Bring everyone together for ten minutes of questions at the end.';
  return plan + (notes ? ' Last time, more people spoke up in small groups.' : ' What worked well last time?');
}

export function Knowledge() {
  const [included, setIncluded] = useState({ guests: true, notes: true, feedback: false });
  const answer = exampleAnswer(included);
  return <section className="hm-knowledge hm-block" id="knowledge">
    <div className="hm-narrative">
      <h2>Grow a little <em>wiser with Sage.</em></h2>
      <p>You remember that the last workshop went well. Your notes tell you why.</p>
      <p>Link the guest list, your notes and the feedback. Now you and your agent can piece together a plan for next time. Write down what worked and the next conversation starts there.</p>
      <p className="hm-invite">Choose which notes to share in this example. Watch the answer change.</p>
    </div>
    <div className="hm-memory">
      <div className="hm-prompt">How should I run the next workshop?</div>
      <ul aria-label="Notes in the example answer">
        {sources.map(({ id, name, detail, icon: symbol }) => <li key={id}>
          <button aria-pressed={included[id]} onClick={() => setIncluded(prev => ({ ...prev, [id]: !prev[id] }))}>
            <strong>{icon(symbol)} {name}</strong>
            <span>{detail}</span>
            {icon(included[id] ? 'circle-check' : 'circle-plus')}
          </button>
        </li>)}
      </ul>
      <div className="hm-reply" aria-live="polite" aria-atomic="true">
        <strong>{icon('sparkles')} Example answer</strong>
        <p key={answer}>{answer}</p>
      </div>
    </div>
  </section>;
}

const tools = [
  { label: 'GitHub', icon: 'brand-github', request: 'Which pull requests need my review?', source: 'Pull requests', result: 'Two are waiting. The fix for offline edits is ready for another look.' },
  { label: 'Linear', icon: 'ticket', request: 'What’s blocking the launch?', source: 'Project issues', result: 'The mobile sign-in issue is still open. Jo is testing the fix.' },
  { label: 'Notion', icon: 'brand-notion', request: 'What changed in the brief?', source: 'Project brief', result: 'The deadline moved to Friday. The brief now includes a short video.' },
  { label: 'Plugin', icon: 'puzzle', request: 'Which room fits the workshop?', source: 'Custom room finder', result: 'The studio seats twelve and has a screen. The small meeting room only seats eight.' },
];

export function Connections() {
  const [tool, setTool] = useState(tools[0]);
  const plugin = tool.label === 'Plugin';
  return <section>
    <div className="hm-block">
      <div className="hm-narrative">
        <h2>Bring in context <em>from elsewhere.</em></h2>
        <p>Connect GitHub, Linear or Notion through the Model Context Protocol (MCP). Pick the tools your personal agent can use, even while you’re offline.</p>
        <p>Need a tool of your own? Ask an agent to write a plugin. Review its code, then use it in Edit chat on that device while Sage is open.</p>
        <p>Workspace agents work from shared notes. Your personal connections stay private.</p>
      </div>
      <div className="hm-toolbox">
        <div role="group" aria-label="Explore MCP and plugin examples">
          {tools.map(item => <button key={item.label} aria-pressed={item === tool} onClick={() => setTool(item)}>
            {icon(item.icon)}{item.label}
          </button>)}
        </div>
        <div className="hm-exchange" aria-live="polite">
          <div key={tool.label}>
            <div className="hm-source">{icon(tool.icon)} {tool.source}</div>
            <div className="hm-wire"><span>{plugin ? 'Browser plugin' : 'MCP'}</span></div>
            <div className="hm-answer">
              <strong>{icon('sparkles')} {plugin ? 'Edit chat' : 'Personal agent'} <small>Example</small></strong>
              <p>{tool.request}</p>
              <div>{tool.result}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>;
}
