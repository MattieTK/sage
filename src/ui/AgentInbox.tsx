import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { threadOf } from '../../shared/comments';
import { deviceActivity, inboxItems, type InboxBatch } from '../../shared/inbox';
import { app } from '../client/app';
import { useData } from '../client/observable';
import { openLine, openThread } from './actions';
import { author } from './comments/state';
import { timeAgo } from './util';

const Inbox = createContext({ count: 0, open: () => {} });

export function InboxButton({ mobile = false }: { mobile?: boolean }) {
  const { count, open } = useContext(Inbox);
  if (!count) return null;
  const label = `Agent inbox (${count})`;
  return <button className={mobile ? 'icon-btn mobile-only inbox-bell' : 'nav-item inbox-bell'} aria-label={label} data-tip={label} onClick={open}>
    <i className="ti ti-bell" aria-hidden="true" />
    {!mobile && <><span className="label">Agent inbox</span><span className="count">{count}</span></>}
  </button>;
}

// Only mounted by the sample. The read cursor and review batch disappear on reset.
export function AgentInbox({ children }: { children: ReactNode }) {
  const [after, setAfter] = useState(0);
  const [batch, freeze] = useState<InboxBatch>();
  const close = () => freeze(undefined);
  const store = app.store;
  const data = useData(store, () => deviceActivity(store, after), [after]);
  // Freeze the reviewed batch. Changes arriving while it is open must stay unread.
  const items = inboxItems(store, (batch ?? data)?.events ?? []);
  const mark = () => {
    const last = batch?.events.at(-1)?.n;
    if (!last) return;
    setAfter(last);
    close();
  };
  return <Inbox.Provider value={{ count: items.length, open: () => freeze(data) }}>
    {children}
    {batch && <InboxDialog items={items} close={close} mark={mark} more={batch.more} />}
  </Inbox.Provider>;
}

function InboxDialog({ items, close, mark, more }: {
  items: ReturnType<typeof inboxItems>; close: () => void; mark: () => void; more: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog className="agent-inbox" aria-label="Agent inbox" ref={ref} onCancel={close} onKeyDown={e => e.stopPropagation()}>
    <div className="modal-head">Agent inbox<span className="spacer" /><button className="icon-btn" aria-label="Close inbox" onClick={close}><i className="ti ti-x" /></button></div>
    <div className="modal-body">
      <p className="muted small">Changes since your last review on this device. Marking as read leaves suggestions open.</p>
      {items.map(item => {
        const page = app.store.page(item.pageId);
        const thread = item.kind === 'comment' ? threadOf(app.store, item.id) : undefined;
        const name = author(item.actor).name;
        const label = thread ? !thread.open ? 'Resolved thread' : thread.start.suggest != null ? 'Suggestion' : 'Comment' :
          item.kind === 'page' || item.kind === 'block' ? 'Edited' : item.kind;
        const go = () => {
          if (!page) return;
          close();
          if (thread) openThread(thread);
          else if (item.blockId && app.store.block(item.blockId)) openLine(item.blockId);
          else app.openPage(page.id);
        };
        return <button className="inbox-row" key={item.kind + ':' + item.id + ':' + item.actor} disabled={!page} onClick={go}>
          <span className="muted small">{name} · {timeAgo(item.at)}</span>
          <strong>{label} · {page ? app.ws.pageTitle(page) : 'Unavailable here'}</strong>
          {thread && <span>{thread.start.text}</span>}
          {thread?.start.suggest != null && <span className="inbox-suggest">{thread.start.suggest}</span>}
          {!thread && item.count > 1 && <span className="muted small">{item.count} changes</span>}
        </button>;
      })}
    </div>
    <div className="modal-foot"><button className="btn" onClick={close}>Later</button>
      <button className="btn primary" onClick={mark}>{more ? 'Mark this batch as read' : 'Mark as read'}</button></div>
  </dialog>;
}
