import type { ReactNode } from 'react';
import type { AgentLogItem } from '../../shared/agents';
import { Collapse } from './Disclosure';
import { cx } from './util';

type Tool = Omit<Extract<AgentLogItem, { kind: 'tool' }>, 'at' | 'durationMs'>;

/** One cell per call, in the order requested. A later model response can add more calls. */
export function ToolProgress({ tools, live }: { tools: readonly Pick<Tool, 'id' | 'done' | 'error' | 'name'>[]; live: boolean }) {
  const done = tools.filter(t => t.done).length;
  const failed = tools.filter(t => t.error).length;
  const count = tools.length;
  const summary = done === count ? `${count} tool call${count === 1 ? '' : 's'}` : `${done}/${count} tools`;
  return (
    <span className="tool-progress">
      <span className="tool-cells" aria-hidden="true">
        {tools.map((t, i) => (
          <span key={t.id} className={cx('tool-cell', t.error ? 'failed' : t.done ? 'done' : live && 'pending')}
            title={`${i + 1}. ${t.name.replace(/_/g, ' ')} · ${t.error ? 'Failed' : t.done ? 'Done' : live ? 'Pending' : 'Incomplete'}`} />
        ))}
      </span>
      <span className="tool-count" aria-live="polite" aria-atomic="true">
        {summary}{failed > 0 && <span className="danger"> · {failed} failed</span>}
      </span>
    </span>
  );
}

export function ToolStep({ tool, open, onToggle, live, loading = false, aside }: {
  tool: Tool; open: boolean; onToggle: () => void; live: boolean; loading?: boolean; aside?: string;
}) {
  return (
    <Step
      className={cx('tool', tool.error && 'danger')}
      icon={tool.error ? 'ti-alert-circle' : tool.done ? 'ti-check' : live ? 'ti-loader-2 spin' : 'ti-minus'}
      label={<>{tool.name.replace(/_/g, ' ')} <span className="muted">{tool.hint}</span></>}
      aside={aside}
      detail={<ToolDetail s={tool} loading={loading} live={live} />}
      open={open}
      onToggle={onToggle}
    />
  );
}

/** one line of a run that opens to show more */
export function Step({ icon, label, aside, detail, open, onToggle, className }: { icon: string; label: ReactNode; aside?: string; detail: ReactNode; open: boolean; onToggle?: () => void; className?: string }) {
  return (
    <div className={cx('agent-step', className, open && 'open')}>
      <button type="button" className="agent-step-head" onClick={onToggle} aria-expanded={open} disabled={!onToggle}>
        <i aria-hidden="true" className={'ti ' + icon} />
        <span className="label">{label}</span>
        {aside && <span className="aside">{aside}</span>}
      </button>
      <Collapse open={open && !!detail}>
        <div className="agent-step-detail">{detail}</div>
      </Collapse>
    </div>
  );
}

function ToolDetail({ s, loading, live }: { s: Tool; loading: boolean; live: boolean }) {
  if (s.args === undefined) return <div className="muted small">{loading ? 'Loading…' : 'Not recorded'}</div>;
  return (
    <>
      <div className="agent-detail-label">Arguments</div>
      <pre className="agent-pre">{s.args}</pre>
      <div className="agent-detail-label">{s.error ? 'Error' : 'Result'}</div>
      {s.result === undefined ? <div className="muted small">{s.done ? 'Not recorded' : live ? 'Waiting for the tool…' : 'No result received'}</div> : <pre className={cx('agent-pre', s.error && 'danger')}>{pretty(s.result) || '(empty)'}</pre>}
    </>
  );
}

/** a JSON result laid out like the arguments; anything else as it came */
export function pretty(text: string): string {
  if (!/^\s*[[{]/.test(text)) return text;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text; // cut short (…truncated), or not JSON after all
  }
}
