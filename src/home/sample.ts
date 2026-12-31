// Shared by the illustrated walkthrough and the sandbox. Neither needs a live agent.
export const booking = {
  page: 'Workshop',
  original: '8 seats',
  suggested: '12 seats',
  agent: 'Planning agent',
  comment: 'Twelve people confirmed on the Workshop page. Shall we book four more seats?',
};
export const meeting = {
  asked: 'Wants to run the next workshop',
  agent: 'Meeting agent',
  comment: (when: string) => `${when}, Maya wanted to run the next workshop. I can’t find a follow-up since. Worth bringing up?`,
};
export const trip = {
  page: 'Lisbon',
  source: 'Household',
  task: 'Renew passport',
  agent: 'Look-ahead agent',
  comment: (expires: string) => `Your passport runs out on ${expires}, a week before you fly. I’ve added a task to renew it.`,
};
export const plan = {
  title: 'Workshop plan',
  preparation: ['Check the guest list', 'Share the welcome pack'],
  hostTask: 'Choose a discussion host',
};
export const sampleActions = ['plan', 'comment', 'meeting', 'trip', 'tasks', 'headings', 'properties', 'artifact', 'board', 'search', 'present'] as const;
export type SampleAction = typeof sampleActions[number];
