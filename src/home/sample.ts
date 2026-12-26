// Shared by the illustrated walkthrough and the sandbox. Neither needs a live agent.
export const booking = {
  page: 'Workshop',
  original: '8 seats',
  suggested: '12 seats',
  agent: 'Planning agent',
  comment: 'Twelve people confirmed on the Workshop page. Shall we book four more seats?',
};
export const plan = {
  title: 'Workshop plan',
  preparation: ['Check the guest list', 'Share the welcome pack'],
  hostTask: 'Choose a discussion host',
};
export const sampleActions = ['plan', 'comment', 'tasks', 'headings', 'properties', 'artifact', 'board', 'search', 'present'] as const;
export type SampleAction = typeof sampleActions[number];
