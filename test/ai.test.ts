import { describe, expect, it, vi } from 'vitest';
import { createAI } from 'agents/models/pi-ai';
import { ANTHROPIC_KEY_HEADER, DEFAULT_MODEL, MODELS, WORKERS_MODELS, modelInfo } from '../shared/models';
import { agentChat } from '../worker/agent';
import { backgroundModels } from '../worker/background-models';
import { workersBinding } from '../worker/inference';

const former = '@cf/moonshotai/kimi-k2.6';
const claude = MODELS.find((m) => m.provider === 'anthropic')!.id;

function request(model = DEFAULT_MODEL, key?: string) {
  return new Request('https://example.com/api/agent/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key && { [ANTHROPIC_KEY_HEADER]: key }) },
    body: JSON.stringify({
      threadId: 't', runId: 'r', context: [], forwardedProps: { model },
      messages: [{ id: 'm', role: 'user', content: 'Find notes on Paris' }],
      tools: [{ name: 'search', description: 'Search for notes', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } }],
    }),
  });
}

function streamedTool() {
  const events = [
    { choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call_123', type: 'function', function: { name: 'search', arguments: '{"query":' } }] } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"Paris"}' } }] } }] },
    { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
    { usage: { prompt_tokens: 5, completion_tokens: 4, total_tokens: 9 } },
  ];
  return new Response(events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join('') + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
}

describe('included AI', () => {
  it('resolves old selections, retains supported choices and never sends a stale model to Workers AI', async () => {
    expect(modelInfo(null).id).toBe(DEFAULT_MODEL);
    expect(modelInfo(former).id).toBe(DEFAULT_MODEL);
    for (const m of MODELS) expect(modelInfo(m.id)).toBe(m);
    const run = vi.fn(streamedTool);
    const reserve = vi.fn(async () => true);
    const response = await agentChat(request(former, 'irrelevant'), { AI: { run } } as never, reserve);
    const events = await response.text();
    expect(events).toContain('TOOL_CALL_START');
    expect(events).toContain('Paris');
    expect(events).toContain('TOOL_CALL_END');
    expect(run).toHaveBeenCalledWith(DEFAULT_MODEL, expect.objectContaining({ tools: [expect.objectContaining({ function: expect.objectContaining({ name: 'search' }) })] }), expect.objectContaining({ returnRawResponse: true }));
    expect(reserve).toHaveBeenCalledTimes(1);
  });

  it('reports exhausted allowance as a recoverable run error before any provider call', async () => {
    const reserve = vi.fn(async () => false);
    const run = vi.fn();
    const env = { AI: { run }, ANTHROPIC_API_KEY: 'server' } as never;
    for (const id of [DEFAULT_MODEL, claude]) {
      const response = await agentChat(request(id), env, reserve);
      const events = await response.text();
      expect(events).toContain('RUN_ERROR');
      expect(events).toContain('ai_quota');
      expect(events).toContain('midnight UTC');
    }
    expect(run).not.toHaveBeenCalled();
    expect(reserve).toHaveBeenCalledTimes(2);
  });

  it('skips unavailable providers and personal Claude calls', async () => {
    const reserve = vi.fn(async () => false);
    for (const id of [DEFAULT_MODEL, claude]) {
      const response = await agentChat(request(id), {} as never, reserve);
      expect(await response.text()).toContain('RUN_ERROR');
    }
    const fetch = vi.fn(async () => Response.json({ error: { message: 'test key' } }, { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    try {
      const response = await agentChat(request(claude, 'personal'), { ANTHROPIC_API_KEY: 'server' } as never, reserve);
      await response.text();
      expect(fetch).toHaveBeenCalledOnce();
      expect(reserve).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('resolves every selectable model in pi, meters each step and redirects old checkpoints', async () => {
    const run = vi.fn(streamedTool);
    const reserve = vi.fn(async () => false).mockResolvedValueOnce(true);
    const ai = createAI({ binding: workersBinding({ run } as unknown as Ai, reserve) });
    const models = backgroundModels(ai, reserve);
    for (const m of WORKERS_MODELS) expect(models.getModel(ai.provider.id, m.id)?.contextWindow).toBe(m.contextWindow);
    for (const id of [former, '@cf/zai-org/glm-5.3-flash', '@cf/deepseek-ai/deepseek-v4-pro-0813']) {
      expect(models.getModel(ai.provider.id, id)).toBeDefined();
      expect(modelInfo(id).id).toBe(DEFAULT_MODEL);
    }
    const old = models.getModel(ai.provider.id, former)!;
    const context = { messages: [{ role: 'user' as const, content: 'Find notes on Paris', timestamp: 1 }] };
    const first = await models.completeSimple(old, context);
    expect(first.content).toContainEqual(expect.objectContaining({ type: 'toolCall', name: 'search', arguments: { query: 'Paris' } }));
    const next = await models.completeSimple(ai(DEFAULT_MODEL), context);
    expect(next.errorMessage).toContain('midnight UTC');
    expect(reserve).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledWith(DEFAULT_MODEL, expect.anything(), expect.anything());
  });
});
