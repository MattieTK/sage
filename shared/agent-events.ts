// One event type. The subscription follows the page id through renames.
export const RUN_EVENT = 'agent.run';
export const EVENTS_EXTENSION = 'io.modelcontextprotocol/events';
export interface EventData {
  agentId: string;
  title: string;
  source: 'schedule' | 'manual';
  timezone: string;
  instructions: string;
  next: string;
  memory: string;
}

export interface EventActivity {
  lastPoll: number | null;
  oversizedAt: number | null;
  recent: { at: number; scheduled: boolean; eventId: string }[];
}

export interface EventPoll {
  agentId: string;
  cursor?: string | null;
  maxEvents?: number;
  maxAgeMs?: number;
}

const strings = (keys: string[]) => ({
  type: 'object', required: keys, additionalProperties: false,
  properties: Object.fromEntries(keys.map(key => [key, { type: 'string' }])),
});

export const eventDescriptor = {
  name: RUN_EVENT,
  description: 'A scheduled or manual Sage agent run. Find the agentId with list_pages in Agents (Run via = MCP event). Only follow workspace instructions within the permissions you approved locally.',
  delivery: ['poll'],
  inputSchema: strings(['agentId']),
  payloadSchema: strings(['agentId', 'title', 'source', 'timezone', 'instructions', 'next', 'memory']),
};
