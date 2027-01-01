import { Fragment, useLayoutEffect, useMemo, useState } from 'react';
import { acceptSuggestion, reviewSuggestion, setResolved, type Thread } from '../../../shared/comments';
import { app } from '../../client/app';
import { wordDiff } from './wordDiff';
import './suggestion.css';

const problems = {
  changed: 'This line changed. Accepting would overwrite newer edits.',
  legacy: 'Sage can’t verify the original line for this older suggestion.',
  detached: 'The quoted words are no longer in this line.',
  ambiguous: 'These words appear more than once in this line.',
  formatting: 'Replacing these words could break the surrounding formatting.',
};

/** where a table's cell needs other words than a line */
const cellProblems: Partial<Record<keyof typeof problems, string>> = {
  changed: 'This cell has been filled in since.',
  detached: 'The cell no longer says this.',
  ambiguous: 'These words appear more than once in this cell.',
};

function Comparison({ before, suggest, quoted, onResize }: { before: string; suggest: string; quoted: boolean; onResize: () => void }) {
  const parts = useMemo(() => wordDiff(before, suggest), [before, suggest]);
  const [full, setFull] = useState(false);
  useLayoutEffect(onResize, [full, onResize]);
  const side = (after: boolean) => parts.map((part, i) => {
    if (after ? part.removed : part.added) return null;
    if (!part.removed && !part.added) return full ? part.text : part.excerpt ?? part.text;
    // Highlight the words, leaving their surrounding spaces intact. A space-only edit gets its own mark.
    const Mark = after ? 'ins' : 'del';
    const change = part.text.trim() || part.text;
    const start = part.text.indexOf(change);
    return <Fragment key={i}>{part.text.slice(0, start)}<Mark>{change}</Mark>{part.text.slice(start + change.length)}</Fragment>;
  });
  return (
    <>
      <div className="csuggest-label">{quoted ? 'Quoted text' : 'Current'}</div>
      <div className="csuggest-text">{before ? side(false) : <em>Empty line</em>}</div>
      <div className="csuggest-label">Suggested</div>
      <div className="csuggest-text">{suggest ? side(true) : <em>{quoted ? 'Delete quoted text' : 'Clear line'}</em>}</div>
      {parts.some((p) => p.excerpt) && (
        <button className="bare-btn csuggest-context" aria-expanded={full} onClick={() => setFull(!full)}>
          {full ? 'Show less context' : 'Show full text'}
        </button>
      )}
    </>
  );
}

export function Suggestion({ thread, readOnly, onResize }: { thread: Thread; readOnly: boolean; onResize: () => void }) {
  const review = useMemo(() => reviewSuggestion(thread), [thread]);
  const suggest = thread.start.suggest;
  if (!review || suggest == null) return null;
  const { before, problem } = review;
  const quoted = !!thread.start.quote;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(suggest);
      app.toast({ title: 'Suggestion copied', ttl: 1500 });
    } catch {
      app.toast({ title: 'Couldn’t copy suggestion', message: 'Select the suggested text and copy it manually.' });
    }
  };
  const accept = () => {
    if (!acceptSuggestion(app.ws, thread.id, { before, suggest }))
      app.toast({ title: 'Suggestion not applied', message: 'The line or thread changed. Review it again.' });
  };
  return (
    <div className="csuggest">
      {thread.open ? (
        <Comparison before={before} suggest={suggest} quoted={quoted} onResize={onResize} />
      ) : (
        <>
          <div className="csuggest-label">Suggested</div>
          <div className="csuggest-text">{suggest || <em>{quoted ? 'Delete quoted text' : 'Clear line'}</em>}</div>
        </>
      )}
      {thread.open && problem && <div className="csuggest-warning" role="status">{(thread.start.cell && cellProblems[problem]) || problems[problem]}</div>}
      {thread.open && !readOnly && (
        <div className="csuggest-actions">
          {problem && suggest && (
            <button className="btn small" onClick={copy}>
              <i aria-hidden="true" className="ti ti-copy" />Copy suggestion
            </button>
          )}
          {!problem && (
            <button className="btn small primary" onClick={accept} title="Change the line and resolve this thread">
              Accept
            </button>
          )}
          <button className="btn small ghost" onClick={() => setResolved(app.ws, thread.id, true)}>Dismiss</button>
        </div>
      )}
    </div>
  );
}
