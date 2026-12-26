import { useId, useRef, useState } from 'react';
import { chatModes, type ChatMode } from '../ai/chat-access';
import { Popover } from './Menu';

export const modeCopy = {
  read: {
    label: 'Read only', icon: 'ti-eye',
    detail: 'Read the workspace and reply only in chat.',
    hint: 'The agent can’t make changes.',
    prompts: ['Summarize what I did this week', 'What’s overdue?', 'What are the key points on this page?'],
  },
  suggest: {
    label: 'Suggest', icon: 'ti-message-2',
    detail: 'Leave comments and propose edits for review.',
    hint: 'You decide which edits to accept.',
    prompts: ['Suggest a clearer opening for this page', 'Comment on anything that needs evidence', 'Suggest shorter wording for long sentences'],
  },
  edit: {
    label: 'Edit', icon: 'ti-pencil',
    detail: 'Edit your workspace and use enabled plugins.',
    hint: 'Edits are attributed to the agent and undoable.',
    prompts: ['Summarize what I did this week', 'Plan my day in today’s journal', 'Create a reading list with authors and ratings', 'Make a word count plugin for the status bar'],
  },
};

export function ChatModePicker({ mode, disabled, onChange }: { mode: ChatMode; disabled: boolean; onChange: (mode: ChatMode) => void }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const current = modeCopy[mode];
  function close() {
    setAnchor(null);
    trigger.current?.focus();
  }
  return <>
    <button type="button" className="btn small chat-mode" ref={trigger} disabled={disabled}
      aria-haspopup="menu" aria-expanded={!!anchor} aria-label={`Chat mode, ${current.label}`}
      onMouseDown={e => { if (anchor) e.stopPropagation(); }}
      onClick={e => setAnchor(anchor ? null : e.currentTarget.getBoundingClientRect())}
      onKeyDown={e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          setAnchor(e.currentTarget.getBoundingClientRect());
        }
      }}>
      <i aria-hidden="true" className={'ti ' + current.icon} />{current.label}
      <i aria-hidden="true" className="ti ti-chevron-down" />
    </button>
    {anchor && <Popover x={anchor.left} y={anchor.bottom + 4} width={384} onClose={close}>
      <div role="menu" aria-label="Chat mode" aria-describedby={id} onKeyDown={e => {
        if (e.key === 'Escape' || e.key === 'Tab') {
          e.stopPropagation();
          if (e.key === 'Escape') e.preventDefault();
          close();
          return;
        }
        const buttons = [...e.currentTarget.querySelectorAll('button')];
        const at = buttons.indexOf(e.target as HTMLButtonElement);
        const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1 }[e.key];
        if (next === undefined) return;
        e.preventDefault();
        e.stopPropagation();
        buttons[(next + buttons.length) % buttons.length].focus();
      }}>
        {chatModes.map(value => {
          const { label, icon, detail } = modeCopy[value];
          return <button key={value} type="button" role="menuitemradio" className="bare-btn menu-item chat-choice"
            aria-checked={mode === value} aria-label={label} aria-describedby={id + value}
            tabIndex={-1} autoFocus={mode === value} onClick={() => { onChange(value); close(); }}>
            <i aria-hidden="true" className={'ti ' + icon} />
            <span><b>{label}</b><span className="desc" id={id + value}>{detail}</span></span>
            {mode === value && <i aria-hidden="true" className="ti ti-check" />}
          </button>;
        })}
      </div>
      <div className="chat-scope muted small" id={id}>This controls in-app chat tools. The model can read your workspace in every mode. Background agents and MCP keep their own access.</div>
    </Popover>}
  </>;
}
