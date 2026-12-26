// An input for the query language with context-aware autocomplete. Used by search, the Tasks
// overview and collection view filters, so writing a query feels the same everywhere.
//
// It stays calm while you type: a filter you're halfway through (`@Pro` on the way to `@Projects`) is not
// an error. What's wrong is said once the query has settled: after a pause with nothing left to suggest,
// when the box loses focus, or when Enter runs it. The message has a place that takes no part in the
// layout around it, so showing it moves nothing.
import { useId, useMemo, useRef, useState } from 'react';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { checkQuery, type QueryFix } from '../../shared/query';
import { app } from '../client/app';
import { Popover, MenuList, type MenuItem } from './Menu';
import { cx, composing } from './util';
import { isComplete, replaceEnd, suggestFor, tokenAt, type Suggestion, type SuggestSource } from './querySuggest';

/** how long typing must pause before a broken query is called broken */
const SETTLE_MS = 600;

/** the workspace as suggestions see it, read as it is now; tags and page titles only when a token asks for them */
const source = (): SuggestSource => ({
  collections: app.store.liveCollections(),
  members: app.members(),
  get tags() {
    return app.store.allTags();
  },
  pageTitles: (collectionId) => app.store.livePages().flatMap((p) => (!collectionId || p.collectionId === collectionId ? [p.title] : [])),
});

const check = (q: string) => checkQuery(q, { store: app.store, members: app.members(), me: app.me.id });

export function QueryInput({
  value,
  onChange,
  onSubmit,
  placeholder,
  autoFocus,
  className,
  onKeyDown,
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit?: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const own = useRef<HTMLInputElement>(null);
  const ref = inputRef ?? own;
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [active, setActiveState] = useState(-1);
  // the latest active index, readable synchronously by fast consecutive key events
  const activeRef = useRef(-1);
  const setActive = (v: number | ((a: number) => number)) => {
    activeRef.current = typeof v === 'function' ? v(activeRef.current) : v;
    setActiveState(activeRef.current);
  };
  // the token whose suggestions Escape hid, and the one the person picked a suggestion in (↑/↓ or the mouse)
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [chose, setChoseState] = useState<string | null>(null);
  const choseRef = useRef<string | null>(null);
  const setChose = (t: string | null) => {
    choseRef.current = t;
    setChoseState(t);
  };
  const hintId = useId();
  // the query as it was when it last settled by blur or Enter; a query shown from the start counts as settled
  const [settledOn, setSettledOn] = useState<string | null>(value);
  const [paused] = useDebouncedValue(value, { wait: SETTLE_MS });

  const { token, start } = tokenAt(value, caret);
  // a suggestion that is just what's typed already (a finished @todo) has nothing to add
  const offered = useMemo(() => (token ? suggestFor(token, source()).filter((s) => s.insert !== token) : []), [token]);
  const items = focused && token !== dismissed ? offered : [];
  const menuOpen = items.length > 0;
  // A filter that isn't finished yet (`@Pro`, `@Projects.`, `@Projects.Status=`) has its first suggestion
  // highlighted, so Enter completes it; a finished one has none until you move to one, so Enter runs the query.
  const complete = useMemo(() => isComplete(token, (t) => !check(t), source()), [token]);
  const highlightOf = (picked: string | null, at: number) => (!menuOpen ? -1 : picked === token ? Math.min(at, items.length - 1) : complete ? -1 : 0);
  const highlighted = highlightOf(chose, active);

  const problem = useMemo(() => check(value), [value]);
  // settled: Enter ran it or the box lost focus, or typing paused with nothing left to offer for the token at the caret
  const settled = settledOn === value || !focused || (paused === value && !offered.length);
  // the box turns red and the message shows together, and never under the suggestions
  const showProblem = !!problem && settled && !menuOpen;

  const place = (next: string, pos: number) => {
    onChange(next);
    setActive(-1);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(pos, pos);
      setCaret(pos);
    });
  };
  const accept = (s: Suggestion) => {
    const after = value.slice(replaceEnd(value, start, caret, s.insert));
    const needsSpace = !s.insert.endsWith('=') && !s.insert.endsWith('.') && !s.insert.endsWith(' ') && !after.startsWith(' ');
    place(value.slice(0, start) + s.insert + (needsSpace ? ' ' : '') + after, start + s.insert.length + (needsSpace ? 1 : 0));
  };
  const applyFix = (f: QueryFix) => {
    const next = value.slice(0, f.start) + f.insert + value.slice(f.end);
    // the corrected query is as settled as the one it corrects: if something else is still wrong, say so at once
    setSettledOn(next);
    // the caret stays where it was in the text (usually the end, where you were typing), moved by the correction
    place(next, caret >= f.end ? caret + f.insert.length - (f.end - f.start) : f.start + f.insert.length);
  };

  const rect = menuOpen && ref.current ? ref.current.getBoundingClientRect() : null;
  const menu: MenuItem[] = items.map((s, i) => ({ id: s.insert + i, label: s.label, icon: s.icon, desc: s.desc }));
  const help = problem && !problem.fix ? problem.message.slice(problem.problem.length).trim() : '';
  return (
    <>
      <input
        ref={ref}
        className={cx(className, showProblem && 'has-error')}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        spellCheck={false}
        onFocus={() => setFocused(true)}
        onBlur={() => setTimeout(() => setFocused(false), 120)}
        onChange={(e) => {
          onChange(e.target.value);
          setCaret(e.target.selectionStart ?? e.target.value.length);
          setDismissed(null);
          setChose(null);
          setActive(-1);
        }}
        onSelect={(e) => setCaret((e.target as HTMLInputElement).selectionStart ?? 0)}
        onKeyDown={(e) => {
          if (composing(e)) return;
          if (menuOpen) {
            // read through the refs: two keys can arrive before React renders the first
            const now = highlightOf(choseRef.current, activeRef.current);
            const move = (d: number) => {
              e.preventDefault();
              setChose(token);
              const from = now < 0 ? (d > 0 ? -1 : 0) : now;
              setActive((from + d + items.length) % items.length);
            };
            if (e.key === 'ArrowDown') return move(1);
            if (e.key === 'ArrowUp') return move(-1);
            if (e.key === 'Tab' || (e.key === 'Enter' && now >= 0)) return (e.preventDefault(), accept(items[Math.max(0, now)]));
            if (e.key === 'Escape') return (e.preventDefault(), e.stopPropagation(), setDismissed(token));
          }
          if (e.key === 'Enter') {
            // Enter runs the query: it has settled, and the suggestions for the token it ended on are done with
            setSettledOn(value);
            setDismissed(token);
            onSubmit?.(value);
          }
          onKeyDown?.(e);
        }}
        aria-invalid={showProblem}
        aria-describedby={showProblem ? hintId : undefined}
      />
      <div className="query-hint-anchor">
        {showProblem && (
          <div className="query-hint" id={hintId} role="status">
            {problem.problem}{' '}
            {problem.fix ? (
              <>
                Did you mean{' '}
                <button type="button" className="query-fix" title="Correct it" onMouseDown={(e) => e.preventDefault()} onClick={() => applyFix(problem.fix!)}>
                  {problem.fix.label}
                </button>
                ?
              </>
            ) : (
              <span className="query-hint-help">{help}</span>
            )}
          </div>
        )}
      </div>
      {rect && (
        <Popover x={rect.left} y={rect.bottom + 4} anchorBottom={rect.top} width={Math.min(420, Math.max(300, rect.width / 2))} className="query-suggest">
          <MenuList
            items={menu}
            active={highlighted}
            onActive={(i) => {
              setChose(token);
              setActive(i);
            }}
            onPick={(it) => accept(items[menu.findIndex((m) => m.id === it.id)])}
          />
          <div className="query-suggest-foot">
            {highlighted >= 0 ? (
              <>
                <kbd>↵</kbd> or <kbd>Tab</kbd> insert · <kbd>↑</kbd><kbd>↓</kbd> choose · <kbd>Esc</kbd> hide
              </>
            ) : (
              <>
                <kbd>Tab</kbd> insert · <kbd>↑</kbd><kbd>↓</kbd> choose · {onSubmit && <><kbd>↵</kbd> run · </>}<kbd>Esc</kbd> hide
              </>
            )}
          </div>
        </Popover>
      )}
    </>
  );
}
