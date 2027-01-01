import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatClient } from '@tanstack/ai-client';
import { toolDefinition } from '@tanstack/ai/client';
import { createAI } from 'agents/models/pi-ai';
import { ANTHROPIC_KEY_HEADER, OPENAI_AUTH_SCHEME, OPENAI_MODELS, OPENAI_REASONING } from '../shared/models';
import { AI_KEY, anthropicKeySlot, openAIKeySlot } from '../src/ai/config';
import { chatConnection } from '../src/ai/connection';
import { agentChat } from '../worker/agent';
import { backgroundModels } from '../worker/background-models';
import { workersBinding } from '../worker/inference';

const model = OPENAI_MODELS[1].id;
const personal = 'mock-personal';
const server = 'mock-server';
const reasoning = { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'mock-encrypted-reasoning' };
const call = { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'search', arguments: '{"query":"Paris"}' };
const answer = { type: 'message', id: 'msg_1', role: 'assistant', content: [{ type: 'output_text', text: 'Found it', annotations: [] }] };

function stream(tool: boolean) {
  const item = tool ? call : answer;
  const response = { id: 'resp_1', model, status: 'completed', output: tool ? [reasoning, item] : [item], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } };
  const events = [
    { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
    ...(tool ? [
      { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: reasoning.id, summary: [] } },
      { type: 'response.output_item.done', output_index: 0, item: reasoning },
    ] : []),
    { type: 'response.output_item.added', item: tool ? { ...call, arguments: '' } : { ...answer, content: [] } },
    ...(tool ? ['{"query":', '"Paris"}'] : ['Found ', 'it']).map(delta => ({
      type: tool ? 'response.function_call_arguments.delta' : 'response.output_text.delta', item_id: item.id, delta, content_index: 0,
    })),
    ...(tool ? [{ type: 'response.function_call_arguments.done', item_id: call.id, arguments: call.arguments }] : []),
    { type: 'response.output_item.done', item },
    { type: 'response.completed', response },
  ];
  return new Response(events.map((e, i) => 'event: ' + e.type + '\ndata: ' + JSON.stringify({ output_index: tool ? 1 : 0, ...e, sequence_number: i }) + '\n\n').join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function request(key?: string, id: string = model, reasoning?: string) {
  return new Request('https://example.test/api/agent/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [ANTHROPIC_KEY_HEADER]: 'unrelated', ...(key && { Authorization: OPENAI_AUTH_SCHEME + key }) },
    body: JSON.stringify({ threadId: 't', runId: 'r', context: [], forwardedProps: { model: id, reasoning }, tools: [], messages: [{ id: 'm', role: 'user', content: 'Hello' }] }),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('OpenAI Responses', () => {
  it('keeps personal keys isolated by account and provider when switching models', async () => {
    const requests: Headers[] = [];
    vi.stubGlobal('localStorage', { getItem: (k: string) => k === openAIKeySlot('u') ? personal : k === anthropicKeySlot('u') ? 'other-key' : k === AI_KEY ? 'unowned' : null });
    vi.stubGlobal('fetch', async (_input: string, init: RequestInit) => {
      requests.push(new Headers(init.headers));
      return new Response('', { headers: { 'Content-Type': 'text/event-stream' } });
    });
    for (const [provider, user] of [['openai', 'v'], ['anthropic', 'u'], ['anthropic', 'v'], ['workers-ai', 'u']] as const) {
      const client = new ChatClient({ threadId: 't', connection: chatConnection(provider, user) });
      await client.sendMessage('Hello');
    }
    expect(requests.map(h => h.get('Authorization'))).toEqual([null, null, null, null]);
    expect(requests.map(h => h.get(ANTHROPIC_KEY_HEADER))).toEqual([null, 'other-key', null, null]);
    expect(requests.map(h => h.get('X-Sage-User'))).toEqual(['v', 'u', 'v', 'u']);
  });

  it('streams a tool through the real chat client and sends its result with only the selected personal key', async () => {
    const reserve = vi.fn(async () => false);
    const record = vi.fn();
    const requests: Request[] = [];
    const browser: Request[] = [];
    vi.stubGlobal('localStorage', { getItem: (k: string) => k === openAIKeySlot('u') ? personal : k === anthropicKeySlot('u') ? 'other-key' : k === AI_KEY ? 'unowned' : null });
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      if (input === '/api/agent/chat') {
        const req = new Request('https://example.test' + input, init);
        browser.push(new Request(req.url, init));
        return agentChat(req, { OPENAI_API_KEY: server } as never, reserve, record);
      }
      requests.push(new Request(input, init));
      return stream(requests.length === 1);
    });
    const search = vi.fn(async (_args: unknown) => 'Paris notes');
    const tool = toolDefinition({ name: 'search', description: 'Find notes', inputSchema: {
      type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'],
    } }).client(search);
    const client = new ChatClient({ threadId: 't', connection: chatConnection('workers-ai'), tools: [tool] });
    client.updateOptions({ connection: chatConnection('openai', 'u'), forwardedProps: { model, reasoning: 'high', system: 'Find notes' } });
    await client.sendMessage('Paris');
    expect(client.getError()).toBeUndefined();
    expect(search).toHaveBeenCalledOnce();
    expect(search.mock.calls[0][0]).toEqual({ query: 'Paris' });
    expect(JSON.stringify(client.getMessages())).toContain('Found it');
    expect(browser).toHaveLength(2);
    expect(requests).toHaveLength(2);
    for (const req of browser) {
      expect(req.redirect).toBe('error');
      expect(req.headers.get('Authorization')).toBe(OPENAI_AUTH_SCHEME + personal);
      expect(req.headers.has(ANTHROPIC_KEY_HEADER)).toBe(false);
      expect(await req.text()).not.toContain(personal);
    }
    for (const [i, req] of requests.entries()) {
      expect(req.url).toBe('https://api.openai.com/v1/responses');
      expect(req.headers.get('Authorization')).toBe('Bearer ' + personal);
      const body = await req.json() as { input: unknown[] };
      expect(body).toMatchObject({ model, stream: true, store: false, reasoning: { effort: 'high' }, include: ['reasoning.encrypted_content'], tools: [{ type: 'function', name: 'search', strict: false, parameters: { required: ['query'] } }] });
      expect(JSON.stringify(body)).not.toContain(personal);
      if (i) expect(body.input).toContainEqual(expect.objectContaining({ type: 'reasoning', encrypted_content: reasoning.encrypted_content }));
      if (i) expect(body.input).toContainEqual(expect.objectContaining({ type: 'function_call_output', call_id: call.call_id, output: expect.stringContaining('Paris notes') }));
    }
    expect(reserve).not.toHaveBeenCalled();
    expect(JSON.stringify(record.mock.calls)).not.toContain(personal);
  });

  it.each(OPENAI_MODELS)('uses the selected $id for server-funded chat', async ({ id }) => {
    const reserve = vi.fn(async () => true);
    const send = vi.fn(async (_input: string, _init: RequestInit) => stream(false));
    vi.stubGlobal('fetch', send);
    const events = await (await agentChat(request(undefined, id), { OPENAI_API_KEY: server } as never, reserve)).text();
    expect(events).toContain('TEXT_MESSAGE_CONTENT');
    expect(events).not.toContain('RUN_ERROR');
    expect(JSON.parse(String(send.mock.calls[0][1].body))).toMatchObject({ model: id, stream: true, store: false, reasoning: { effort: 'low' } });
    expect(reserve).toHaveBeenCalledOnce();
  });

  it.each(OPENAI_MODELS)('sends each reasoning level to $id in chat and pi', async ({ id }) => {
    const reserve = vi.fn(async () => true);
    const ai = createAI({ binding: workersBinding(undefined, reserve) });
    const models = backgroundModels(ai, reserve, server);
    const selected = models.getModel('openai', id)!;
    const send = vi.fn(async (_input: string, _init: RequestInit) => stream(false));
    vi.stubGlobal('fetch', send);
    for (const { id: level } of OPENAI_REASONING) {
      const effort = level === 'off' ? 'none' : level;
      const chat = await agentChat(request(personal, id, level), {} as never, reserve);
      expect(await chat.text()).not.toContain('RUN_ERROR');
      const result = await models.completeSimple(selected, {
        messages: [{ role: 'user', content: 'Hello', timestamp: 1 }],
      }, level === 'off' ? {} : { reasoning: level });
      expect(result.errorMessage).toBeUndefined();
      expect(send).toHaveBeenCalledTimes(2);
      for (const [, init] of send.mock.calls)
        expect(JSON.parse(String(init.body))).toMatchObject({ model: id, reasoning: { effort }, store: false });
      send.mockClear();
    }
  });

  it('reports missing keys, rejects invalid credentials without echoing them, and meters only server calls', async () => {
    const reserve = vi.fn(async () => false).mockResolvedValueOnce(true);
    const send = vi.fn(async (_input: string, _init: RequestInit) => Response.json({ error: { message: 'Incorrect key ' + personal + server } }, { status: 401 }));
    vi.stubGlobal('fetch', send);
    const env = { OPENAI_API_KEY: server } as never;
    expect(await (await agentChat(request(), {} as never, reserve)).text()).toContain('key_required');
    for (const key of [personal, undefined]) {
      const events = await (await agentChat(request(key), env, reserve)).text();
      expect(events).toContain('RUN_ERROR');
      expect(events).toContain(key ? 'key_required' : 'model_unavailable');
      expect(events).not.toContain(personal);
      expect(events).not.toContain(server);
    }
    expect(await (await agentChat(request(), env, reserve)).text()).toContain('ai_quota');
    expect(send.mock.calls.map(([, init]) => new Headers(init.headers).get('Authorization'))).toEqual(['Bearer ' + personal, 'Bearer ' + server]);
    expect(reserve).toHaveBeenCalledTimes(2);
  });

  it('resolves pi checkpoints, uses only the server key and reserves each step including follow-ups', async () => {
    const reserve = vi.fn(async () => false).mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    const ai = createAI({ binding: workersBinding(undefined, reserve) });
    const requests: Request[] = [];
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      requests.push(new Request(input, init));
      return stream(requests.length === 1);
    });
    const context = {
      messages: [{ role: 'user' as const, content: 'Paris', timestamp: 1 }],
      tools: [{ name: 'search', description: 'Find notes', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } }],
    };
    const missing = backgroundModels(ai, reserve);
    expect((await missing.completeSimple(missing.getModel('openai', model)!, context)).errorMessage).toContain('server');
    expect(reserve).not.toHaveBeenCalled();
    const models = backgroundModels(ai, reserve, server);
    for (const m of OPENAI_MODELS) expect(models.getModel('openai', m.id)).toBeDefined();
    const selected = models.getModel('openai', model)!;
    expect(JSON.stringify(selected)).not.toContain(server);
    const first = await models.completeSimple(selected, context, { reasoning: 'xhigh' });
    expect(first.errorMessage).toBeUndefined();
    const tool = first.content.find(c => c.type === 'toolCall')!;
    expect(tool.arguments).toEqual({ query: 'Paris' });
    const next = await models.completeSimple(selected, { ...context, messages: [...context.messages, first, {
      role: 'toolResult', toolName: 'search', toolCallId: tool.id, content: [{ type: 'text', text: 'Paris notes' }], isError: false, timestamp: 2,
    }] }, { reasoning: 'xhigh' });
    expect(next.content).toContainEqual(expect.objectContaining({ text: 'Found it' }));
    expect((await models.completeSimple(selected, context)).errorMessage).toContain('midnight UTC');
    expect(reserve).toHaveBeenCalledTimes(3);
    expect(requests).toHaveLength(2);
    for (const req of requests) expect(req.headers.get('Authorization')).toBe('Bearer ' + server);
    expect(await requests[0].json()).toMatchObject({
      model, store: false, reasoning: { effort: 'xhigh' },
      input: expect.arrayContaining([expect.objectContaining({ type: 'additional_tools', tools: [expect.objectContaining({ name: 'search' })] })]),
    });
    const followUp = await requests[1].json();
    expect(followUp).toMatchObject({ model, reasoning: { effort: 'xhigh' } });
    expect(JSON.stringify(followUp)).toContain('Paris notes');
    expect(JSON.stringify(followUp)).toContain(reasoning.encrypted_content);
  });
});
