// pi renders the background agent's system sections before every model step. The role, job and now sections
// share one briefing, so a step reads the config and asks the workspace for the brief once, not once a section.
import { beforeEach, expect, it, vi } from 'vitest';
// pi's own loop over the sections, so the test renders them exactly as a step does
import { renderSections } from '../node_modules/@earendil-works/pi-durable/dist/harness/prompt.js';

vi.mock('cloudflare:workers', () => ({ DurableObject: class { constructor(public ctx: unknown, public env: unknown) {} }, exports: {} }));
const pi = vi.hoisted(() => ({ open: undefined as undefined | ((o: { storage: unknown; context: unknown; onWake: unknown }) => Promise<unknown>) }));
vi.mock('agents/harness/pi', () => ({ PiHarness: class { constructor(o: { harness: typeof pi.open }) { pi.open = o.harness; } } }));
vi.mock('agents/lifecycle', () => ({ Lifecycle: { install: () => ({ use() { return this; } }) } }));
vi.mock('agents/schedules', () => ({ Scheduler: class {} }));
vi.mock('agents/models/pi-ai', () => ({ createAI: () => Object.assign(() => ({}), { provider: { id: 'workers-ai' } }) }));
vi.mock('../worker/background-models', () => ({ backgroundModels: () => ({}) }));
vi.mock('@earendil-works/pi-durable', async (real) => ({ ...await real<object>(), Harness: { open: async () => ({}) } }));
const brief = (instructions: string) => ({ ownerName: 'Owner', hasConnections: false, webHosts: [] as string[], instructions });
const ws = vi.hoisted(() => ({ agentBrief: vi.fn() }));
vi.mock('../worker/objects', () => ({ workspace: () => ws, directory: () => ({}) }));
const { BackgroundAgentDO } = await import('../worker/background-agent');

const CONFIG = { agentId: 'a1', workspaceId: 'w1', name: 'Tidy', timezone: 'UTC', model: 'm', enabled: true };
const get = vi.fn(async (key: string) => (key === 'config' ? CONFIG : undefined));
const configReads = () => get.mock.calls.filter(([key]) => key === 'config').length;

async function agent() {
  const ctx = { storage: { get, sql: { exec: () => ({ toArray: () => [] }) } }, waitUntil: () => {} };
  const agent = new BackgroundAgentDO(ctx as never, {} as never);
  await pi.open!({ storage: {}, context: {}, onWake: () => {} });
  const sections = agent.registry.snapshot().sections().map(s => s.section);
  const reported: string[] = [];
  // one step: pi builds a fresh input for each preparation and renders the sections in order with it
  const step = () => renderSections(sections, { shown: {} } as never, new Map(), (_e: unknown, s: { key: string }) => void reported.push(s.key), {} as never);
  return { step, reported };
}

beforeEach(() => {
  vi.clearAllMocks();
  ws.agentBrief.mockReset().mockImplementation(async () => brief('Tidy the inbox.'));
});

it('briefs once per step and afresh on the next', async () => {
  const { step } = await agent();
  get.mockClear();
  const first = await step();
  expect(ws.agentBrief).toHaveBeenCalledTimes(1);
  expect(configReads()).toBe(1);
  expect([...first.keys()]).toEqual(['role', 'job', 'now', 'syntax']);
  expect(first.get('job')).toBe('<job>\nTidy the inbox.\n</job>');

  // instructions edited between steps reach the next step
  ws.agentBrief.mockResolvedValueOnce(brief('Water the plants.'));
  const second = await step();
  expect(ws.agentBrief).toHaveBeenCalledTimes(2);
  expect(configReads()).toBe(2);
  expect(second.get('job')).toBe('<job>\nWater the plants.\n</job>');
});

it('fails every briefing section together when the brief cannot be read', async () => {
  const { step, reported } = await agent();
  ws.agentBrief.mockRejectedValue(new Error('unavailable'));
  const desired = await step();
  expect(reported).toEqual(['role', 'job', 'now']);
  expect([...desired.keys()]).toEqual(['syntax']);
});
