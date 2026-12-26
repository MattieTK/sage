import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANTHROPIC_KEY_HEADER, DEFAULT_MODEL, MODELS } from '../shared/models';
import { agentChat } from '../worker/agent';

// Tools run in the browser, so every tool round of one answer is a new request that resends the
// system prompt, the tool schemas and the history. Workers AI only reuses that prefix when the
// request reaches the instance that cached it, which is what x-session-affinity asks for.

const USER = 'user-4f1c9a';
const OTHER_USER = 'user-7b2e0d';
const THREAD = 'sage-agent-Q3xk81PzLm0a';
const OTHER_THREAD = 'sage-agent-Vb92ksLq0TzW';
const claude = MODELS.find((m) => m.provider === 'anthropic')!.id;

const tools = [{ name: 'search', description: 'Search for notes', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } }];
const question = { id: 'm1', role: 'user', content: 'Find notes on Paris' };
// the second round: the browser ran the tool and posts its result back
const afterTool = [
  question,
  { id: 'm2', role: 'assistant', content: '', toolCalls: [{ id: 'call_1', type: 'function', function: { name: 'search', arguments: '{"query":"Paris"}' } }] },
  { id: 'm3', role: 'tool', toolCallId: 'call_1', content: 'Paris notes' },
];

function request(threadId: string, runId: string, messages: unknown[], model = DEFAULT_MODEL, key?: string) {
  return new Request('https://example.com/api/agent/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key && { [ANTHROPIC_KEY_HEADER]: key }) },
    body: JSON.stringify({ threadId, runId, context: [], forwardedProps: { model, system: 'You are Sage.' }, messages, tools }),
  });
}

function answer() {
  const events = [
    { choices: [{ index: 0, delta: { role: 'assistant', content: 'Done.' } }] },
    { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
  ];
  return new Response(events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join('') + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
}

/** the x-session-affinity header Workers AI received for one chat request */
async function affinity(user: string, threadId: string, runId: string, messages: unknown[]) {
  const run = vi.fn(async (_model: string, _input: unknown, _options: AiOptions) => answer());
  const response = await agentChat(request(threadId, runId, messages), { AI: { run } } as never, async () => true, () => {}, user);
  await response.text();
  expect(run).toHaveBeenCalledTimes(1);
  const options = run.mock.calls[0][2] as AiOptions & { extraHeaders?: Record<string, string> };
  return options.extraHeaders?.['x-session-affinity'];
}

describe('chat session affinity on Workers AI', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('routes every tool round of one conversation to the same instance, and no other conversation with it', async () => {
    const first = await affinity(USER, THREAD, 'run-1', [question]);
    const second = await affinity(USER, THREAD, 'run-2', afterTool);
    expect(first).toMatch(/^sage-[\w-]{22}$/);
    expect(second).toBe(first);

    expect(await affinity(USER, OTHER_THREAD, 'run-3', [question])).not.toBe(first);
    // the same thread id under another account is another conversation
    expect(await affinity(OTHER_USER, THREAD, 'run-4', [question])).not.toBe(first);
  });

  it('keeps raw identifiers out of the header', async () => {
    const header = (await affinity(USER, THREAD, 'run-1', [question]))!;
    for (const raw of [USER, THREAD, 'user', 'sage-agent', 'run-1', '4f1c9a', 'Q3xk81PzLm0a']) expect(header).not.toContain(raw);
  });

  it('sends nothing extra to other providers', async () => {
    const sent: Headers[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(new Headers(init?.headers));
      return Response.json({ type: 'error', error: { type: 'invalid_request_error', message: 'stop' } }, { status: 400 });
    }));
    const response = await agentChat(request(THREAD, 'run-1', [question], claude, 'personal'), {} as never, async () => true, () => {}, USER);
    await response.text();
    expect(sent.length).toBeGreaterThan(0);
    for (const headers of sent) expect(headers.has('x-session-affinity')).toBe(false);
  });
});
