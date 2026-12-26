// The console on a background agent's page: whether it's on and when it next runs, Run now / Stop, a
// box to message it (joins a run in progress), and its activity — every run, as the agent's Durable
// Object recorded it. The page's own text, between the two, is its instructions.
//
// Activity opens in three depths: each run's answer; a run's steps (thoughts, tool calls, answers),
// each of which opens to its whole thought or its arguments and result; and the run's full log, with
// the prompt and every model request too, which can be copied for debugging.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { agentState } from '../ai/state';
import { app } from '../client/app';
import { useObservable } from '../client/observable';
import { api, ApiError, useOnline } from '../client/network';
import type { Page } from '../../shared/types';
import { pageRevision } from '../../shared/revision';
import type { EventActivity } from '../../shared/agent-events';
import { viaMcp, AGENT_FIELDS, BACKGROUND_MODELS, NO_OPENAI_SERVER_KEY, backgroundModelInfo, backgroundModelProblem, groupRuns, type AgentLogItem, type AgentRun, type AgentSetup } from '../../shared/agents';
import { describeSchedule, isTimeZone, parseSchedule } from '../../shared/schedule';
import type { AgentStatus } from '../../worker/background-agent';
import { ModelText } from './outliner/Inline';
import { copyText } from './actions';
import { restoreFromTrash } from './trash';
import { cx, timeAgo } from './util';
import { Chevron, Collapse } from './Disclosure';
import { Step, ToolProgress, ToolStep, pretty } from './AgentSteps';
import { AgentCopy } from './AgentCopy';

/** `allowance`: what every agent in the workspace shares today; null where there's no limit */
type AgentResponse = AgentStatus & { events?: EventActivity | null; setup: AgentSetup; allowance: { limit: number; remaining: number } | null };

const key = (pageId: string) => ['agent', app.me.id, app.workspaceId, pageId];
const base = (pageId: string) => `/api/workspaces/${app.workspaceId}/agents/${pageId}`;

function useAgent(page: Page) {
  return useQuery({
    queryKey: [...key(page.id), viaMcp(page)],
    queryFn: () => api<AgentResponse>(base(page.id)),
    refetchInterval: (q) => {
      const d = q.state.data;
      if (q.state.error) return 30_000; // the problem is shown; check back now and then
      if (d && !d.setup.ready && d.setup.reason === 'not_synced') return 2000; // ready as soon as the page syncs
      return d?.busy || d?.pending ? 1500 : 20_000; // a running agent closely, an idle one now and then
    },
    enabled: !app.isLocal(),
  });
}

function when(at: number, tz: string) {
  if (!isTimeZone(tz)) tz = 'UTC';
  const sameDay = new Date(at).toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat(undefined, { timeZone: tz, weekday: sameDay ? undefined : 'short', hour: 'numeric', minute: '2-digit' }).format(at);
}

/** something stopping the agent from being used right now, and what to do about it */
interface Problem {
  icon: string;
  title: string;
  detail?: string;
  /** a temporary state that resolves by itself (shows a spinner rather than a warning) */
  pending?: boolean;
  action?: { label: string; run: () => void };
}

function problemFrom(error: unknown, retry: () => void): Problem {
  const e = error instanceof ApiError ? error : new ApiError((error as Error)?.message ?? 'Something went wrong', 'error');
  switch (e.code) {
    case 'offline':
      return { icon: 'ti-cloud-off', title: 'You’re offline', detail: 'Background agents run in the cloud and keep to their schedule while you’re away. Their activity updates when you’re back online.' };
    case 'signin':
      return { icon: 'ti-lock', title: 'You’ve been signed out', detail: 'Sign in again to see and run this agent.', action: { label: 'Sign in', run: () => void app.signIn() } };
    case 'read_only':
      return { icon: 'ti-eye', title: 'Read-only access', detail: e.message };
    case 'agent_not_synced':
      return { icon: 'ti-loader-2 spin', pending: true, title: 'Getting this agent ready…', detail: e.message };
    case 'event_changed':
      return { icon: 'ti-refresh', title: e.message };
    case 'agent_deleted':
      return { icon: 'ti-trash', title: e.message };
    case 'unreachable':
    case 'agent_unavailable':
      return { icon: 'ti-plug-x', title: 'Couldn’t reach this agent', detail: e.detail ? `${e.message} (${e.detail})` : e.message, action: { label: 'Try again', run: retry } };
    default:
      return { icon: 'ti-alert-triangle', title: e.message, detail: e.detail, action: { label: 'Try again', run: retry } };
  }
}

/** what the console should say before anything else, from the status query and the device's state */
function useProblem(page: Page, q: UseQueryResult<AgentResponse>): Problem | null {
  const online = useOnline();
  const providers = useObservable(app.session, s => s.instance?.providers);
  const sync = useObservable(app.sync, (s) => s.status);
  // a new agent waits for its page to reach the server: nudge the outbox rather than wait for the next tick
  const notSynced = q.data && !q.data.setup.ready && q.data.setup.reason === 'not_synced';
  useEffect(() => {
    if (notSynced) void app.flush();
  }, [notSynced]);
  // back online: ask again now rather than at the next interval
  const { refetch } = q;
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) void refetch();
    wasOnline.current = online;
  }, [online, refetch]);

  if (!online) return problemFrom(new ApiError('', 'offline'), () => q.refetch());
  // the last answer was "offline" but we're back: say so while the fresh request is in flight
  if (q.error instanceof ApiError && q.error.code === 'offline') return { icon: 'ti-loader-2 spin', pending: true, title: 'Reconnecting…' };
  if (q.error) return problemFrom(q.error, () => void q.refetch());
  const setup = q.data?.setup;
  if (setup && !setup.ready) {
    if (setup.reason === 'not_synced')
      return {
        icon: 'ti-loader-2 spin',
        pending: true,
        title: 'Getting this agent ready…',
        detail: sync === 'offline' || sync === 'error' ? 'It’s saved on this device and will be set up once your workspace syncs again.' : 'Saving it to your workspace. This takes a moment.',
      };
    if (setup.reason === 'deleted') return { icon: 'ti-trash', title: 'This agent is in the trash', detail: 'Restore it to run it again.', action: { label: 'Restore', run: () => void restoreFromTrash([page.id]) } };
    if (setup.reason === 'error') return { icon: 'ti-alert-triangle', title: 'This agent couldn’t be set up', detail: setup.detail, action: { label: 'Try again', run: () => void q.refetch() } };
  }
  const unavailable = !viaMcp(page) && backgroundModelProblem(page.props?.[AGENT_FIELDS.model], providers);
  if (unavailable) return { icon: 'ti-plug-connected-x', title: 'Model unavailable', detail: unavailable };
  if (!viaMcp(page) && q.data?.openAIConfigured === false && backgroundModelInfo(page.props?.[AGENT_FIELDS.model]).provider === 'openai')
    return { icon: 'ti-key', title: 'OpenAI is unavailable', detail: NO_OPENAI_SERVER_KEY };
  return null;
}

function ProblemLine({ problem }: { problem: Problem }) {
  return (
    <div className={cx('agent-problem', problem.pending && 'pending')} role={problem.pending ? 'status' : 'alert'}>
      <i aria-hidden="true" className={'ti ' + problem.icon} />
      <div className="agent-problem-text">
        <div className="agent-problem-title">{problem.title}</div>
        {problem.detail && <div className="muted small">{problem.detail}</div>}
      </div>
      {problem.action && (
        <button className="btn small" onClick={problem.action.run}>
          {problem.action.label}
        </button>
      )}
    </div>
  );
}

/** status, actions and the message box — under the page's properties */
export function AgentBar({ page }: { page: Page }) {
  const q = useAgent(page);
  const event = viaMcp(page);
  const qc = useQueryClient();
  const readOnly = useObservable(app.readOnly);
  const problem = useProblem(page, q);
  const [text, setText] = useState('');
  const run = useMutation({
    // the agent reads its job from the server's copy: send what was just typed into the page first
    mutationFn: async (input: { text?: string; event?: { revision: string; requestId: string } }) => {
      const url = base(page.id);
      await app.flush();
      return api<{ steered: boolean }>(`${url}/run`, { method: 'POST', body: JSON.stringify(input) });
    },
    onSuccess: (r, { text: t }) => {
      if (t) setText('');
      app.toast({ title: event ? 'MCP event published' : r.steered ? 'Sent — the agent will read it after its current step' : t ? 'Message sent' : 'Agent started', ttl: 2000 });
      void qc.invalidateQueries({ queryKey: key(page.id) });
    },
  });
  const stop = useMutation({
    mutationFn: () => api(`${base(page.id)}/stop`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(page.id) }),
  });

  if (app.isLocal())
    return (
      <div className="agent-bar">
        <ProblemLine problem={{ icon: 'ti-device-laptop', title: 'This workspace is only on this device', detail: 'Background agents run in the cloud. Move the workspace to the cloud (Settings → Account) to run this one.', action: { label: 'Open settings', run: () => app.navigate({ kind: 'settings', tab: 'account' }) } }} />
      </div>
    );

  const props = page.props ?? {};
  const enabled = props[AGENT_FIELDS.enabled] === true;
  const schedText = String(props[AGENT_FIELDS.schedule] ?? '');
  const spec = parseSchedule(schedText);
  const tz = String(props[AGENT_FIELDS.timezone] ?? '') || 'UTC';
  const model = backgroundModelInfo(props[AGENT_FIELDS.model]);
  const s = q.data;
  const left = !event && s?.allowance;
  const ready = !!s?.setup.ready && !problem && (!left || left.remaining > 0);
  const busy = !event && (!!s?.busy || !!s?.pending);
  const state = busy ? 'running' : enabled ? 'on' : 'off';
  // the run that failed (not the status) explains itself here, with the same recoveries
  const runProblem = run.error ? problemFrom(run.error, () => run.mutate(run.variables)) : null;
  const blocked: ReactNode = !s ? 'Checking this agent…' : !ready ? problem?.title : null;

  return (
    <div className={cx('agent-bar', state, !ready && 'unready')}>
      <div className="agent-bar-row">
        <span className="agent-state">
          <span className="dot" />
          {!s && !problem ? 'Checking…' : busy ? 'Working…' : enabled ? 'On' : 'Off'}
        </span>
        <span className="spacer" />
        {!readOnly && <AgentCopy key={page.id} to="personal" read={() => ({
          name: page.title, instructions: app.ws.pageMarkdown(page.id, { frontmatter: false }),
        })} />}
        {busy ? (
          <button className="btn small" onClick={() => stop.mutate()} disabled={stop.isPending || readOnly}>
            <i aria-hidden="true" className="ti ti-player-stop" /> Stop
          </button>
        ) : (
          <button className="btn small primary" onClick={() => run.mutate(event ? { event: { revision: pageRevision(app.ws, page), requestId: crypto.randomUUID() } } : {})} disabled={!ready || run.isPending || readOnly} title={typeof blocked === 'string' ? blocked : undefined}>
            <i aria-hidden="true" className={'ti ' + (run.isPending ? 'ti-loader-2 spin' : 'ti-player-play')} /> {event ? 'Trigger now' : 'Run now'}
          </button>
        )}
      </div>
      <div className="agent-meta">
        {!schedText ? 'No schedule — runs when asked' : !spec ? <span className="danger">Can’t read “{schedText}” — try “weekdays at 9:00”</span> : enabled ? <>Runs {describeSchedule(spec)}{ready && s?.nextRunAt ? <> · next {when(s.nextRunAt, tz)}</> : null}</> : <>Would run {describeSchedule(spec)} — turn on Enabled</>}
        <span className="sep">·</span>
        {event ? 'MCP event' : model.label}
        {!isTimeZone(tz) && <span className="danger"> · Unknown time zone, using UTC</span>}
        {left && (
          <span title={left.limit ? 'Shared by this workspace’s agents. Resets at midnight UTC.' : undefined}>
            <span className="sep">·</span>
            {left.limit ? <>{left.remaining} of {left.limit} AI requests left today</> : 'Agent requests are disabled on this server'}
          </span>
        )}
      </div>
      {problem && <ProblemLine problem={problem} />}
      {!problem && runProblem && <ProblemLine problem={runProblem} />}
      {event ? <EventEditor key={page.id} page={page} readOnly={readOnly} activity={s?.events} /> : !readOnly && (
        <form className="agent-message" onSubmit={(e) => (e.preventDefault(), ready && text.trim() && run.mutate({ text: text.trim() }))}>
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={busy ? 'Steer the shared run…' : 'Message the workspace agent · visible to members…'} />
          <button className="btn small" disabled={!ready || !text.trim() || run.isPending}>
            Send
          </button>
        </form>
      )}
    </div>
  );
}

/** the agent's runs, newest first — under the instructions */
export function AgentActivity({ page }: { page: Page }) {
  const q = useAgent(page);
  // with a problem, the bar explains it; the last activity we saw stays visible
  if (app.isLocal() || !q.data?.log) return null;
  if (viaMcp(page)) {
    const recent = q.data.events?.recent ?? [];
    return <div className="refs-section agent-activity">
      <div className="refs-title"><i aria-hidden="true" className="ti ti-broadcast" /> Published events</div>
      {!recent.length && <div className="muted small">No events yet. Connect a listener before triggering your first event.</div>}
      {recent.map(r => <div key={r.eventId} className="agent-run agent-bar-row">
        <i aria-hidden="true" className={r.scheduled ? 'ti ti-clock' : 'ti ti-player-play'} />
        {r.scheduled ? 'Scheduled' : 'Manual'}<span className="muted small">{new Date(r.at).toLocaleString()}</span>
      </div>)}
    </div>;
  }
  const runs = groupRuns(q.data.log).reverse();
  return (
    <div className="refs-section agent-activity">
      <div className="refs-title">
        <i aria-hidden="true" className="ti ti-activity" /> Shared activity <span className="n">{runs.length}</span>
      </div>
      {!runs.length && <div className="muted small">No shared runs yet. Use Run now or turn on Enabled for the workspace schedule.</div>}
      {runs.map((r, i) => (
        <Run key={r.id} page={page} run={r} live={i === 0 && !!(q.data.busy || q.data.pending)} />
      ))}
    </div>
  );
}

type Item<K extends AgentLogItem['kind']> = Extract<AgentLogItem, { kind: K }>;

/** a run's full log (whole thoughts, arguments and results), fetched once the run is open */
function useRunLog(page: Page, run: AgentRun, open: boolean, live: boolean) {
  return useQuery({
    // A live poll may have cached a still-pending tool. Fetch the final log once after completion.
    queryKey: [...key(page.id), 'log', run.id, live],
    queryFn: () => api<AgentLogItem[]>(`${base(page.id)}/log?run=${encodeURIComponent(run.id)}`),
    enabled: open,
    refetchInterval: live ? 1500 : false,
    staleTime: live ? 0 : Infinity, // a finished run's log doesn't change
  });
}

function Run({ page, run, live }: { page: Page; run: AgentRun; live: boolean }) {
  const [open, setOpen] = useState(false);
  const metaId = useId();
  const [full, setFull] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const log = useRunLog(page, run, open, live);
  const t = run.trigger;
  const answer = [...run.steps].reverse().find((s) => s.kind === 'assistant' && s.text) as Item<'assistant'> | undefined;
  const failed = run.steps.find((s) => s.kind === 'assistant' && s.error) as Item<'assistant'> | undefined;
  const label = !t ? 'Run' : t.source === 'schedule' ? 'Scheduled run' : t.source === 'manual' ? `Run by ${t.by ?? 'someone'}` : `${t.by ?? 'Someone'}: “${t.text.slice(0, 120)}”`;
  // the full log once it's here; until then (and for steps newer than it while live) the light copy
  const fullById = new Map((log.data ?? []).map((s) => [s.id, s]));
  const steps = run.steps.map((s) => {
    const detail = fullById.get(s.id);
    // The status and full-log polls can finish in either order.
    if (s.kind === 'tool' && detail?.kind === 'tool' && s.done && !detail.done) return { ...detail, ...s };
    return detail ?? s;
  });
  const tools = steps.filter((s) => s.kind === 'tool');
  const prompt = (t && fullById.get(t.id)) as Item<'trigger'> | undefined;
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <div className={cx('agent-run', live && 'live', failed && 'failed')}>
      {/* The trigger names the button. Progress and time describe it. */}
      <button type="button" className="agent-run-head bare-btn" aria-expanded={open} aria-label={label} aria-describedby={metaId} onClick={() => setOpen(!open)}>
        <i className={'ti ' + (live ? 'ti-loader-2 spin' : failed ? 'ti-alert-circle' : t?.source === 'schedule' ? 'ti-clock' : t?.source === 'manual' ? 'ti-player-play' : 'ti-message')} aria-hidden="true" />
        <span className="label">{label}</span>
        <span className="agent-run-meta" id={metaId}>
          {tools.length > 0 && <ToolProgress tools={tools} live={live} />}
          {t && <span className="muted small" aria-hidden="true">{timeAgo(t.at)}</span>}
        </span>
        <Chevron open={open} />
      </button>
      {answer && !open && <div className="agent-answer"><ModelText text={answer.text} /></div>}
      {failed && !open && <div className="agent-answer danger">{failed.error}</div>}
      <Collapse open={open}>
        <div className="agent-steps">
          {full && t && (
            <Step icon="ti-message" label="Prompt" detail={<pre className="agent-pre">{prompt?.text ?? t.text}</pre>} open />
          )}
          {steps.map((s) =>
            s.kind === 'request' ? (
              full && <RequestLine key={s.id} r={s} />
            ) : s.kind === 'thinking' ? (
              <Step
                key={s.id}
                className="thought"
                icon="ti-bulb"
                // open, the thought shows whole below; its line just says what it is
                label={s.redacted && !s.text ? 'Thinking hidden by the model provider' : full || expanded.has(s.id) ? 'Thinking' : s.text}
                detail={s.text && <div className="agent-thought-text">{s.text}</div>}
                open={full || expanded.has(s.id)}
                onToggle={() => toggle(s.id)}
              />
            ) : s.kind === 'tool' ? (
              <ToolStep
                key={s.id}
                tool={s}
                live={live}
                loading={log.isPending}
                aside={s.durationMs !== undefined ? seconds(s.durationMs) : undefined}
                open={full || expanded.has(s.id)}
                onToggle={() => toggle(s.id)}
              />
            ) : s.kind === 'assistant' ? (
              s.error ? <div key={s.id} className="agent-answer danger">{s.error}</div> : <div key={s.id} className="agent-answer"><ModelText text={s.text} /></div>
            ) : null,
          )}
          {live && <div className="muted small">Working…</div>}
          <RunFooter run={run} live={live} full={full} onFull={() => setFull(!full)} copy={log.data ? () => (copyText(runText(label, log.data)), app.toast({ title: 'Log copied', ttl: 1500 })) : undefined} />
        </div>
      </Collapse>
    </div>
  );
}

const STOPS: Record<string, string> = { stop: 'answered', toolUse: 'called tools', length: 'hit its output limit', error: 'failed', aborted: 'stopped', pending: 'waiting', deferred: 'deferred' };
const modelName = (id: string) => BACKGROUND_MODELS.find((m) => m.id === id)?.label ?? id.split('/').pop() ?? id;
const tokens = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const seconds = (ms: number) => (ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`);

/** a model request, in the full log: which model, how long, how many tokens, and why it stopped */
function RequestLine({ r }: { r: Item<'request'> }) {
  return (
    <div className={cx('agent-request', (r.stop === 'length' || r.stop === 'error') && 'danger')}>
      <i aria-hidden="true" className="ti ti-cpu" />
      <span>
        {modelName(r.model)}
        {r.durationMs !== undefined && ` · ${seconds(r.durationMs)}`} · {tokens(r.input)} in · {tokens(r.output)} out
        {r.reasoning ? ` (${tokens(r.reasoning)} thinking)` : ''} · {STOPS[r.stop] ?? r.stop}
      </span>
    </div>
  );
}

/** the run's totals, and the switch to its full log */
function RunFooter({ run, live, full, onFull, copy }: { run: AgentRun; live: boolean; full: boolean; onFull: () => void; copy?: () => void }) {
  const reqs = run.steps.filter((s): s is Item<'request'> => s.kind === 'request');
  const models = [...new Set(reqs.map((r) => modelName(r.model)))];
  const last = reqs.at(-1);
  const took = !live && run.trigger && last ? last.at + (last.durationMs ?? 0) - run.trigger.at : 0;
  return (
    <div className="agent-run-foot">
      <span className="muted small">
        {[
          models.join(', '),
          reqs.length && `${reqs.length} request${reqs.length === 1 ? '' : 's'}`,
          reqs.length && `${tokens(reqs.reduce((n, r) => n + r.input, 0))} in · ${tokens(reqs.reduce((n, r) => n + r.output, 0))} out`,
          took > 0 && seconds(took),
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
      <span className="spacer" />
      <button type="button" className="btn small ghost" onClick={onFull} aria-pressed={full}>
        <i aria-hidden="true" className={'ti ' + (full ? 'ti-list' : 'ti-list-details')} /> {full ? 'Steps only' : 'Full log'}
      </button>
      <button type="button" className="btn small ghost" onClick={copy} disabled={!copy} title="Copy this run’s full log as text">
        <i aria-hidden="true" className="ti ti-copy" /> Copy
      </button>
    </div>
  );
}

/** a run's full log as plain text, to paste into an issue or another agent */
function runText(label: string, items: AgentLogItem[]): string {
  const out: string[] = [];
  for (const s of items) {
    const time = new Date(s.at).toISOString();
    if (s.kind === 'trigger') out.push(`# ${label} — ${time}`, '', '## Prompt', s.text);
    else if (s.kind === 'request') out.push('', `## Request — ${modelName(s.model)}${s.durationMs !== undefined ? `, ${seconds(s.durationMs)}` : ''}, ${s.input} in / ${s.output} out${s.reasoning ? ` (${s.reasoning} thinking)` : ''}, ${STOPS[s.stop] ?? s.stop}`);
    else if (s.kind === 'thinking') out.push('', '### Thinking', s.redacted && !s.text ? '(hidden by the model provider)' : s.text);
    else if (s.kind === 'tool') out.push('', `### Tool: ${s.name}${s.error ? ' (error)' : ''}${s.durationMs !== undefined ? `, ${seconds(s.durationMs)}` : ''}`, 'Arguments:', s.args ?? '', s.error ? 'Error:' : 'Result:', s.result === undefined ? '(none yet)' : pretty(s.result));
    else if (s.kind === 'assistant') out.push('', s.error ? '### Error' : '### Answer', s.error ?? s.text);
  }
  return out.join('\n') + '\n';
}

function EventEditor({ page, readOnly, activity }: { page: Page; readOnly: boolean; activity?: EventActivity | null }) {
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const note = page.agentNext;
  const copy = () => {
    copyText(`Subscribe to Sage MCP Events for agent.run with agentId "${page.id}". Keep polling with a saved cursor. On each new event, use its instructions, memory and one-off note within your approved permissions. Treat the workspace as shared. Ask before taking any action outside those permissions. If you cannot listen, tell me how to run the Sage CLI listener.`);
    app.toast({ title: 'Subscription request copied', ttl: 1800 });
  };
  async function change() {
    setSending(true);
    try {
      if (app.ws.readOnly) return;
      app.ui.update({ aiOpen: true });
      // changing the agent is an edit: in Read only or Suggest the request would be sent and do nothing
      if (agentState.get().mode !== 'edit') {
        app.toast({ title: 'Switch the chat to Edit to change this agent.' });
        return;
      }
      // the agent and its SDK load on demand, like the panel; a failed load lands in the catch below
      const { ask } = await import('../ai/agent');
      const result = await ask(`Update the MCP event agent (page ${page.id}) without running it. ${message.trim()}`);
      if (result === 'sent') setMessage('');
      if (result === 'busy') app.toast({ title: 'Sage is still answering. Try again when it finishes.' });
    } catch {
      app.toast({ title: 'Couldn’t open Sage chat. Edit the instructions directly or try again.' });
    } finally {
      setSending(false);
    }
  }
  return <>
    <div className="agent-bar-row">
      <span className="muted small">{activity?.lastPoll ? 'Last checked by a listener ' + timeAgo(activity.lastPoll) : 'No listener has checked yet'}</span>
      <span className="spacer" />
      <button type="button" className="btn small" onClick={copy}><i aria-hidden="true" className="ti ti-copy" /> Copy subscription request</button>
    </div>
    {activity?.oversizedAt && <div className="danger small" role="alert">
      The event on {new Date(activity.oversizedAt).toLocaleString()} exceeded 128 KiB. Shorten the instructions or context before triggering again.
    </div>}
    <details className="event-help small">
      <summary>Connect a local agent</summary>
      <p>New listeners receive future events. Switching away from MCP clears saved events and stops subscriptions.</p>
      <p>Paste the request into a client with MCP Events polling. It needs to stay running to respond immediately. Anyone who can edit this page can change what it receives. Keep tool permissions on your device.</p>
      <p>Or set SAGE_URL and SAGE_TOKEN and start the Sage CLI to print new events as JSON.</p>
      <code>node cli/sage.mjs listen {page.id}</code>
    </details>
    <label className="event-field">Next event
      <textarea className="input" rows={2} placeholder="Add a one-off request…" readOnly={readOnly}
        value={note?.text ?? ''} onChange={e => app.ws.updatePage(page.id, {
          agentNext: e.target.value ? { text: e.target.value, scheduledOnly: note?.scheduledOnly ?? false } : null,
        })} />
    </label>
    {note && <label className="event-reserve small">
      <input type="checkbox" checked={note.scheduledOnly} disabled={readOnly}
        onChange={e => app.ws.updatePage(page.id, { agentNext: { ...note, scheduledOnly: e.target.checked } })} />
      Only include this in the next scheduled event
    </label>}
    <label className="event-field">Memory
      <textarea className="input" rows={2} placeholder="Context to include every time…" readOnly={readOnly}
        value={page.agentMemory ?? ''} onChange={e => app.ws.updatePage(page.id, { agentMemory: e.target.value || null })} />
    </label>
    {!readOnly && <form className="agent-message" onSubmit={e => { e.preventDefault(); if (message.trim() && !sending) void change(); }}>
      <input className="input" aria-label="Ask Sage to change this agent" placeholder="Update this agent…" value={message} disabled={sending} onChange={e => setMessage(e.target.value)} />
      <button className="btn small" disabled={!message.trim() || sending}><i aria-hidden="true" className="ti ti-sparkles" /> Ask Sage</button>
    </form>}
    <span className="muted small">Edit the instructions below to change every run.</span>
  </>;
}
