import { hostPoll, voteTitle } from './poll';
import { booking, meeting as oneToOne, trip } from './sample';
import { addThread } from '../../shared/comments';
import { todayIso, iso, today, addDays } from '../../shared/dates';
import { HLC } from '../../shared/hlc';
import { ensureBasics, addPins } from '../../shared/seed/basics';
import { Store } from '../../shared/store';
import { Workspace } from '../../shared/workspace';
import type { Member } from '../../shared/types';

// Like any Sage workspace, tasks live on lines. The board groups pages by a choice field.
export function sampleWorkspace(me: Member) {
  const store = new Store();
  const clock = new HLC('sample');
  const members: Member[] = [me, { id: 'maya', name: 'Maya', handle: 'maya', role: 'member' }];
  const workspace = (actor: Workspace['actor']) => new Workspace(store, clock, actor, () => {}, () => members);
  const seed = workspace(me);
  ensureBasics(seed);
  const collection = seed.createCollection({
    name: 'Projects', itemName: 'Project', icon: 'ti-folder',
    fields: [
      { id: 'status', label: 'Status', type: 'choice', choices: [
        { id: 'planned', label: 'Planned', color: '#dde8f8' },
        { id: 'active', label: 'In progress', color: '#fbe7cf' },
        { id: 'done', label: 'Done', color: '#dcf0e1' },
      ] },
      { id: 'owner', label: 'Owner', type: 'user', icon: 'ti-user' },
      { id: 'vote', label: 'Vote leader', type: 'text', icon: 'ti-rosette' },
      { id: 'due', label: 'Due date', type: 'datetime', icon: 'ti-calendar' },
      { id: 'tags', label: 'Tags', type: 'tag', many: true, icon: 'ti-tag' },
    ],
    views: [
      { id: 'board', label: 'Board', type: 'board', groupFieldId: 'status', fieldIds: ['owner', 'vote', 'due'], sortFieldId: 'custom' },
      { id: 'table', label: 'Table', type: 'table', fieldIds: ['status', 'owner', 'due', 'tags'] },
      { id: 'calendar', label: 'Calendar', type: 'calendar', dateFieldId: 'due' },
    ],
    related: '@task @linkto=$currentpage',
  });
  function project(title: string, status: string, owner: string, days: number, tag: string, markdown: string) {
    return seed.createPage({ title, collectionId: collection.id, markdown,
      props: { status, owner, due: iso(addDays(today(), days)), tags: [tag] } });
  }
  const workshop = project(booking.page, 'active', me.id, 3, 'planning',
    '- Maya updated the guest list. 12 people confirmed.\n- [ ] Check the room has a screen');
  const discussion = project('Discussion host', 'planned', 'maya', 7, 'team', '- Choose a host for the next discussion.');
  project('Reading group', 'planned', me.id, 12, 'team', '- Choose the next book together.');
  project('Welcome pack', 'active', 'maya', 2, 'planning', '- [ ] Add directions from the station');
  project('Invitations', 'done', me.id, -2, 'planning', '- Everyone has the agenda.');
  project('Feedback survey', 'done', 'maya', -1, 'research', '- Send the survey after the session.');
  const notes = seed.createPage({ title: 'Workshop notes', collectionId: 'notes', icon: 'ti-notebook',
    markdown: '# Before the session\n- Check the guest list on [[Workshop]]. #planning\n- [ ] Share the [[Welcome pack]]\n# What worked last time\n- Small groups made it easier to speak up.\n- Keep the last ten minutes for questions.\n# Next time\n- Ask for feedback on the new format.' });
  const update = seed.createPage({ title: 'Project update', collectionId: 'notes', icon: 'ti-presentation',
    markdown: `# Where we stand
- \`\`\`chart
  bar
  query: @"Projects" @page
  by: Status
  details: Owner, Due date, Tags
  \`\`\`
- Note: Ask Maya which project needs another pair of hands.
# Workshop checklist
- Book a room that fits everyone.
- Share the welcome pack.
- Leave ten minutes for questions.
# Who should host the discussion?` });
  for (const page of [update, discussion]) seed.createArtifact({ pageId: page.id }, { title: voteTitle, html: hostPoll });
  seed.setProp(discussion.id, 'vote', 'Vote open');
  addPins(seed, [workshop.id, notes.id, update.id]);
  const journal = seed.journal(todayIso(), me.id);
  seed.insertMarkdown(journal.id, `- Weekly plans with Maya #planning
  - [x] Send the [[Invitations]]
  - [ ] Book ${booking.original} for the [[${booking.page}]] @${iso(addDays(today(), 3))}
  - [ ] Pick a [[Discussion host]]
- Read the [[Workshop notes]] before the call.`);
  const task = store.childrenOf(journal.id, store.childrenOf(journal.id, null)[0].id)[1];
  const agent = workspace({ id: 'agent:planning', name: booking.agent, isAgent: true });
  addThread(agent, { blockId: task.id, quote: booking.original, suggest: booking.suggested, text: booking.comment });
  // Fictional meeting and native People links. The frame never contacts a calendar.
  const people = seed.createCollection({ name: 'People', itemName: 'Person', icon: 'ti-users',
    fields: [{ id: 'email', label: 'Email', type: 'text' }] });
  for (const name of ['Maya', 'Jo']) {
    seed.createPage({ title: name, collectionId: people.id, props: { email: name.toLowerCase() + '@example.com' } });
  }
  // What Maya asked for a fortnight ago, and the comment that brings it back up today.
  const before = addDays(today(), -14);
  const earlier = seed.journal(iso(before), me.id);
  seed.insertMarkdown(earlier.id, `- 09:30  One-to-one with [[Maya]]
  - Twelve people came to the workshop
  - ${oneToOne.asked}
  - [x] Send the feedback survey`);
  const asked = store.childrenOf(earlier.id, store.childrenOf(earlier.id, null)[0].id)[1];
  const catchUp = seed.createBlock({ pageId: journal.id }, { text: '09:30  One-to-one with [[Maya]]' });
  seed.insertMarkdown(journal.id, '- [ ] Dates for the next workshop', { parentId: catchUp.id });
  const meeting = seed.createBlock({ pageId: journal.id }, { text: '10:00  Weekly planning · [[Maya]], [[Jo]]' });
  const minutes = { pageId: journal.id, parentId: meeting.id };
  const summary = seed.createBlock(minutes, { text: 'Meeting recap pending' });
  const own = seed.createBlock(minutes, { text: 'My notes' });
  seed.createBlock({ pageId: journal.id, parentId: own.id }, { text: 'Ask if the venue has a screen.' });
  const log = seed.createBlock({ pageId: journal.id }, { text: 'Agent log summary pending' });
  members.push({ ...agent.actor, handle: 'planning', role: 'member' });
  addThread(agent, { blockId: summary.id, quote: summary.text,
    text: 'From the sample Meet notes · Weekly planning, 10:00. Add this recap to your journal?',
    suggest: 'Maya confirmed twelve guests. We agreed to send directions and choose a discussion host.' });
  const reader = workspace({ id: 'agent:meetings', name: oneToOne.agent, isAgent: true });
  members.push({ ...reader.actor, handle: 'meetings', role: 'member' });
  addThread(reader, { blockId: catchUp.id, text: `${oneToOne.comment(`On @${iso(before)}`)} ((${asked.id}))` });
  addThread(agent, { blockId: log.id, quote: log.text,
    text: 'From today’s sample agent log. Keep this in your journal?',
    suggest: 'Reviewed six projects and flagged the change in guest numbers. Two projects are complete.' });
  // Made when it's asked for, so a holiday isn't sitting among the team's projects.
  let lisbon: { page: string; task: string } | undefined;
  function planTrip() {
    if (lisbon) return lisbon;
    const day = (days: number) => '@' + iso(addDays(today(), days));
    seed.createPage({ title: trip.source, collectionId: 'notes', icon: 'ti-home',
      markdown: `- Boiler serviced every spring\n- Passport runs out ${day(81)}\n- Spare keys are with Sam` });
    const page = seed.createPage({ title: trip.page, collectionId: 'notes', icon: 'ti-plane',
      markdown: `- Flying out with Jo ${day(88)}\n- [x] Book the flights\n- [ ] Find a flat near the river\n- [ ] Ask Sam to feed the cat` });
    const ahead = workspace({ id: 'agent:ahead', name: trip.agent, isAgent: true });
    members.push({ ...ahead.actor, handle: 'ahead', role: 'member' });
    ahead.insertMarkdown(page.id, `- [ ] ${trip.task} ${day(4)}`);
    const task = store.childrenOf(page.id, null).at(-1)!;
    addThread(ahead, { blockId: task.id, text: `${trip.comment(day(81))} The date is on [[${trip.source}]].` });
    return lisbon = { page: page.id, task: task.id };
  }
  // Start the visitor with an empty undo history.
  return { store, planTrip, catchUp, asked, ws: workspace(me), members, journal, task, collection, workshop, notes, update, discussion, summary, log };
}
