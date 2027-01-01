import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HotkeysProvider } from '@tanstack/react-hotkeys';
import '../styles.css';
import { app, LOCAL_USER } from '../client/app';
import { trackVisualViewport } from '../client/media';
import { commentsUI, openLineComments } from '../ui/comments/state';
import { AgentInbox } from '../ui/AgentInbox';
import { Shell } from '../ui/Shell';
import { present, stopPresenting } from '../ui/present/state';
import { candidates, voteTitle } from './poll';
import { projectExample } from './project';
import { sampleActions } from './sample';
import { sampleWorkspace } from './demo';

const { store, ws, members, planTrip, catchUp, collection, task, journal, update, discussion, notes, workshop } = sampleWorkspace(LOCAL_USER);
const openPlan = projectExample(ws, notes.id, collection.id);
const ref = { id: 'sample', name: 'Team notebook', local: true, role: 'owner' };
app.session.set({ user: null, workspaces: [ref], current: ref.id });
app.demo = true;
app.workspaceId = ref.id;
app.store = store;
app.ws = ws;
app.sync.update({ workspaceName: ref.name, members });
app.ready.set(true);
trackVisualViewport();
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient()}>
    <HotkeysProvider><AgentInbox><Shell demo /></AgentInbox></HotkeysProvider>
  </QueryClientProvider>,
);

function openThread(page: string, line: string) {
  if (page === journal.id) app.navigate({ kind: 'journal' });
  else app.openPage(page);
  requestAnimationFrame(() => {
    const row = document.querySelector<HTMLElement>(`.row[data-id="${line}"]`);
    if (row?.dataset.key && store.threadStarts({ blockId: line }).some(t => !t.resolvedAt))
      openLineComments(row.dataset.key, page, line, { quote: null });
    else app.toast({ title: 'No open comment on this line', message: 'Reset the sample to try it again.', ttl: 3000 });
  });
}

// Use the same navigation and thread controls as the sidebar and margin marker.
window.addEventListener('message', event => {
  if (event.source !== window.parent || event.origin !== location.origin) return;
  if (!sampleActions.includes(event.data)) return;
  stopPresenting();
  commentsUI.update({ pop: null, draft: null, active: null, focus: null });
  app.ui.update({ palette: null });
  if (event.data === 'plan') {
    void openPlan().then(id => app.openPage(id)).catch(() => {
      app.toast({ title: 'Couldn’t create the sample project', message: 'Reset the notebook to try again.', ttl: 5000 });
    });
  }
  if (event.data === 'present') present(update.id, { rootId: null });
  if (event.data === 'tasks') app.navigate({ kind: 'journal' });
  if (event.data === 'headings') app.openPage(notes.id);
  if (event.data === 'properties') app.openPage(workshop.id);
  if (event.data === 'artifact') {
    // Zoom into the ballot so it appears above the fold even on a phone.
    const ballot = store.blocksOfPage(discussion.id).find(b => b.type === 'artifact' && b.text === voteTitle);
    app.openPage(discussion.id, { focus: ballot?.id });
  }
  if (event.data === 'board') app.navigate({ kind: 'collection', collectionId: collection.id });
  if (event.data === 'search') app.navigate({ kind: 'search', q: '#planning' });
  if (event.data === 'comment') openThread(journal.id, task.id);
  if (event.data === 'meeting') openThread(journal.id, catchUp.id);
  if (event.data === 'trip') {
    const trip = planTrip();
    app.sync.update({ members: [...members] });
    openThread(trip.page, trip.task);
  }
});
window.parent.postMessage('sample-ready', location.origin);

// Only the sample can reflect this poll onto a card. No artifact gets general workspace access.
window.addEventListener('message', event => {
  if (event.origin !== 'null' || event.data?.type !== 'sample:vote') return;
  const polls = Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe[title="' + voteTitle + '"]'));
  if (!polls.some(frame => frame.contentWindow === event.source)) return;
  const choice = event.data.choice;
  if (choice !== 'ready') {
    if (choice !== null && !candidates.includes(choice)) return;
    if (!store.page(discussion.id)) return;
    ws.setProp(discussion.id, 'vote', choice ? choice + ' · 2 of 4 votes' : 'Vote open');
  }
  const leader = candidates.find(name => store.page(discussion.id)?.props.vote === name + ' · 2 of 4 votes');
  for (const frame of polls) frame.contentWindow?.postMessage({ type: 'sample:result', choice: leader ?? null }, '*');
});
