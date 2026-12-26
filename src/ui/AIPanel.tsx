import { HostedTerms } from './HostedTerms';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AgentSelection } from '../ai/draft';
import { isNarrow } from '../client/media';
import { openLine } from './actions';
import { app } from '../client/app';
import { useObservable } from '../client/observable';
import { agentState, ask, resetAgent, retryLast, setChatMode, stopAgent, type AgentProblem, type ChatItem } from '../ai/agent';
import { ChatModePicker, modeCopy } from './ChatModePicker';
import { ChatHandoff } from './ChatHandoff';
import { AI_MODEL } from '../ai/config';
import { DEFAULT_MODEL } from '../../shared/models';
import { useOnline } from '../client/network';
import { ModelText } from './outliner/Inline';
import { Chevron, Collapse } from './Disclosure';
import { ToolProgress, ToolStep } from './AgentSteps';

export default function AIPanel() {
  const st = useObservable(agentState);
  const reader = useObservable(app.readOnly);
  const mode = reader ? 'read' : st.busy ? st.lastMode : st.mode;
  const copy = modeCopy[mode];
  const { text, selection } = useObservable(app.agentDraft);
  const composer = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    composer.current?.focus();
  }, [selection]);
  const end = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    // Leave the reader in place when they scroll up to inspect an earlier call.
    if (!st.items.length || st.items.at(-1)?.kind === 'user') follow.current = true;
    if (follow.current) end.current?.scrollIntoView({ block: 'end' });
  }, [st.items]);
  const online = useOnline();
  const hint = !online ? 'Offline · Send when you’re back online.'
    : st.busy ? 'You can draft your next question here.'
    : selection ? 'Selection included with this message only.'
    : copy.hint;
  const send = () => {
    if (text.trim() && online && !st.busy) void ask();
  };
  return (
    <div className="ai-panel">
      <div className="panel-top" style={{ paddingBottom: 8, borderBottom: '1px solid var(--line)' }}>
        <i aria-hidden="true" className="ti ti-sparkles" style={{ color: 'var(--accent)', marginLeft: 6 }} />
        <b style={{ marginLeft: 6 }}>Agent</b>
        <span className="spacer" />
        <ChatModePicker mode={mode} disabled={reader || st.busy} onChange={setChatMode} />
        <button className="icon-btn" title="New conversation" onClick={resetAgent}><i aria-hidden="true" className="ti ti-message-plus" /></button>
        <button className="icon-btn" title="Close" onClick={() => app.ui.update({ aiOpen: false })}><i aria-hidden="true" className="ti ti-x" /></button>
      </div>
      <div className="ai-msgs" onScroll={({ currentTarget: el }) => {
        follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 32;
      }}>
        {!st.items.length && selection && (
          <div className="ai-selection-intro">
            <i aria-hidden="true" className="ti ti-sparkles" />
            <strong>What would you like to know?</strong>
            <span className="muted">{copy.detail} Review the selected words below before sending.</span>
          </div>
        )}
        {!st.items.length && !selection && (
          <div className="muted small">
            <p>{copy.detail}</p>
            {copy.prompts.map((s) => (
              <button key={s} className="bare-btn nav-item" onClick={() => {
                app.agentDraft.update({ text: text ? text + '\n' + s : s });
                composer.current?.focus();
              }}><i aria-hidden="true" className="ti ti-arrow-right" /> <span className="label">{s}</span></button>
            ))}
          </div>
        )}
        <ChatMessages items={st.items} busy={st.busy} />
        {st.problem && <ProblemNote problem={st.problem} online={online} onSend={send} />}
        <div ref={end} />
      </div>
      <div className="ai-input">
        {selection && <SelectionCard selection={selection} onRemove={() => app.agentDraft.update({ selection: undefined })} />}
        <textarea
          ref={composer}
          aria-label="Message the agent"
          placeholder={selection ? 'Ask about this selection…' : 'Ask the agent…  (Enter to send, Shift+Enter for a new line)'}
          value={text}
          onChange={(e) => app.agentDraft.update({ text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), send());
            if (e.key === 'Escape') app.ui.update({ aiOpen: false });
          }}
        />
        <div className="row-flex" style={{ marginTop: 6, flexWrap: 'wrap' }}>
          <span className="muted small" role="status">{hint}</span>
          <span className="spacer" />
          <div className="row-flex" style={{ marginLeft: 'auto' }}>
            {!st.busy && !reader && !app.isLocal() && !selection && <ChatHandoff disabled={!text.trim() || !online} />}
            {st.busy ? <button className="btn small" onClick={stopAgent}>Stop</button> : <button className="btn small primary" onClick={send} disabled={!text.trim() || !online}>Send</button>}
          </div>
        </div>
      </div>
    </div>
  );
}

function SelectionCard({ selection, onRemove }: { selection: AgentSelection; onRemove?: () => void }) {
  const [open, setOpen] = useState(false);
  const { title, lines, quoteAt } = selection;
  const label = quoteAt != null ? 'Quote' : lines.length === 1 ? '1 line' : lines.length + ' lines';
  const preview = useMemo(() => lines.map(l => l.text).join(' · '), [lines]);
  const jump = () => {
    const first = lines.find(line => app.store.block(line.blockId));
    if (!first) return app.toast({ title: 'These lines are no longer available' });
    if (isNarrow()) app.ui.update({ aiOpen: false });
    openLine(first.blockId);
  };
  return (
    <div className="ai-selection">
      <div className="ai-selection-head">
        <button className="bare-btn" aria-expanded={open} onClick={() => setOpen(!open)} title={title}>
          <i aria-hidden="true" className="ti ti-quote" />
          <strong>{title}</strong>
          <span>{label}</span>
          <Chevron open={open} />
        </button>
        {onRemove && <button className="icon-btn" title="Remove selection" aria-label="Remove selection" onClick={onRemove}>
          <i aria-hidden="true" className="ti ti-x" />
        </button>}
      </div>
      {!open && <div className="ai-selection-preview">{preview}</div>}
      <Collapse open={open}>
        <div className="ai-selection-lines" tabIndex={0}>
          {lines.map(line => <div key={line.blockId} style={{ paddingInlineStart: Math.min(line.depth, 6) * 12 }}>{line.text}</div>)}
        </div>
        <button className="bare-btn ai-selection-source" onClick={jump}>
          <i aria-hidden="true" className="ti ti-arrow-up-right" /> Show in page
        </button>
      </Collapse>
    </div>
  );
}

type Call = Extract<ChatItem, { kind: 'tool' }>;

/** Multiple rounds can belong to one reply. Keep the text before the first call
 * and after the last one visible, with intermediate updates in the disclosure. */
export function ChatMessages({ items, busy }: { items: ChatItem[]; busy: boolean }) {
  const rows = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind === 'tool') {
      let last = i;
      for (let j = i + 1; j < items.length && items[j].kind !== 'user' && items[j].kind !== 'error'; j++) {
        if (items[j].kind === 'tool') last = j;
      }
      rows.push(<ChatTools key={`tools-${i}-${item.id}`} steps={items.slice(i, last + 1)} live={busy && last === items.length - 1} />);
      i = last;
    } else if (item.kind === 'assistant') {
      rows.push(<div key={i} className="ai-msg assistant"><ModelText text={item.text} /></div>);
    } else {
      rows.push(<div key={i} className={item.kind === 'user' ? 'ai-msg user' : 'ai-msg danger'}>
        {item.kind === 'user' && item.selection && <SelectionCard selection={item.selection} />}
        {item.text}
      </div>);
    }
  }
  return rows;
}

function ChatTools({ steps, live }: { steps: ChatItem[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  const tools = steps.filter(s => s.kind === 'tool');
  const pending = tools.find(t => !t.done);
  return (
    <div className="ai-tools">
      <button type="button" className="bare-btn ai-tools-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ToolProgress tools={tools} live={live} />
        {live && <span className="ai-tool-now">{pending ? pending.name.replace(/_/g, ' ') : 'Thinking…'}</span>}
        <Chevron open={open} />
      </button>
      <Collapse open={open}>
        <div className="agent-steps">
          {steps.map((step, i) => step.kind === 'tool'
            ? <ChatTool key={`tool-${step.id}`} call={step} live={live} />
            : <div key={i} className="muted small"><ModelText text={step.text} /></div>)}
        </div>
      </Collapse>
    </div>
  );
}

function ChatTool({ call, live }: { call: Call; live: boolean }) {
  const [open, setOpen] = useState(false);
  return <ToolStep tool={{ ...call, hint: summarizeInput(call.input), args: JSON.stringify(call.input, null, 2) }}
    open={open} onToggle={() => setOpen(!open)} live={live} />;
}

function summarizeInput(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const o = input as Record<string, unknown>;
  const v = o.query ?? o.page ?? o.title ?? o.name ?? o.block ?? o.collection ?? o.date ?? '';
  return String(v).slice(0, 40);
}

/** why the last message got no answer, with the way forward */
function ProblemNote({ problem, online, onSend }: { problem: AgentProblem; online: boolean; onSend: () => void }) {
  const action =
    problem.code === 'key_required' ? (
      <>
        <button className="btn small primary" onClick={() => app.navigate({ kind: 'settings', tab: 'ai' })}>Add a key</button>
        <button
          className="btn small"
          onClick={() => {
            localStorage.setItem(AI_MODEL, DEFAULT_MODEL);
            void retryLast();
          }}
        >
          Use Workers AI instead
        </button>
      </>
    ) : problem.code === 'model_unavailable' || problem.code === 'ai_quota' ? (
      <button className="btn small primary" onClick={() => app.navigate({ kind: 'settings', tab: 'ai' })}>Choose a model</button>
    ) : problem.code === 'signin' ? (
      <><button className="btn small primary" onClick={() => void app.signIn()}>Sign in</button>
      <HostedTerms signIn /></>
    ) : problem.code === 'offline' ? (
      online && (
        <button className="btn small primary" onClick={() => (problem.unsent ? onSend() : void retryLast())}>
          {problem.unsent ? 'Send' : 'Send again'}
        </button>
      )
    ) : (
      <button className="btn small primary" onClick={() => void retryLast()}>Try again</button>
    );
  return (
    <div className="ai-problem" role="alert">
      <div className="row-flex" style={{ alignItems: 'flex-start' }}>
        <i aria-hidden="true" className={'ti ' + (problem.code === 'offline' ? 'ti-cloud-off' : problem.code === 'signin' ? 'ti-lock' : problem.code === 'key_required' ? 'ti-key' : problem.code === 'model_unavailable' ? 'ti-plug-connected-x' : 'ti-alert-triangle')} />
        <span style={{ flex: 1 }}>{problem.code === 'offline' && online ? 'You’re back online.' : problem.text}</span>
      </div>
      {action && <div className="row-flex">{action}</div>}
    </div>
  );
}
