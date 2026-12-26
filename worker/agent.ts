// The agent's model loop (TanStack AI, AG-UI over SSE). The Worker only talks to the model: the browser
// declares the tools it can run (Sage's tools and every enabled plugin's), executes them against its
// local replica when the model calls them, and posts the results back in the next request. Edits are
// therefore local-first, attributed to the agent and undoable, exactly like the user's own.
import { chat, chatParamsFromRequest, EventType, maxIterations, mergeAgentTools, toServerSentEventsResponse, type AnyTool, type StreamChunk } from '@tanstack/ai';
import { createCloudflareText } from '@tanstack/ai-cloudflare';
import { createAnthropicChat } from '@tanstack/ai-anthropic';
import { OpenAITextAdapter, type createOpenaiChat } from '@tanstack/ai-openai';
import { OPENAI_PLACEHOLDER, openAIFetch } from './openai';
import { modelInfo, openAIReasoning, ANTHROPIC_KEY_HEADER, OPENAI_AUTH_SCHEME } from '../shared/models';
import { meteredRequest, workersBinding } from './inference';
import { sha256 } from './crypto';
import type { Env } from './env';
import type { Event } from './analytics';

// Strict conversion makes optional arguments required and closes free-form objects
// such as page properties. Keep Sage and plugin schemas intact, as pi does.
class SageOpenAI extends OpenAITextAdapter<Parameters<typeof createOpenaiChat>[0]> {
  protected override convertTools(tools: AnyTool[]) {
    return tools.map(t => ({
      type: 'function' as const, name: t.name, description: t.description,
      parameters: t.inputSchema as Record<string, unknown>, strict: false,
    }));
  }
}

type CloudflareBinding = NonNullable<Parameters<typeof createCloudflareText>[1]['binding']>;

/** a run that fails before reaching the model still answers in the protocol, so the panel shows why */
function runError(params: { threadId: string; runId: string }, message: string, code: string) {
  async function* events(): AsyncIterable<StreamChunk> {
    yield { type: EventType.RUN_STARTED, threadId: params.threadId, runId: params.runId } as StreamChunk;
    yield { type: EventType.RUN_ERROR, message, code, error: { message, code }, threadId: params.threadId, runId: params.runId } as StreamChunk;
  }
  return toServerSentEventsResponse(events());
}

/** Workers AI keeps a prompt's prefix (system prompt, tool schemas, history) cached on the instance that
 *  served it. Tools run in the browser, so each tool round is a new request: naming the conversation sends
 *  them all to that instance. Hashed, so the header carries neither the account nor the thread id. */
async function sessionAffinity(user: string, threadId: string) {
  return 'sage-' + (await sha256(`${user}\n${threadId}`)).slice(0, 22);
}

/** `record` hears how each request went: which model, and whether it started (worker/analytics.ts) */
export async function agentChat(req: Request, env: Env, reserve: () => Promise<boolean>, record: (e: Pick<Event, 'name' | 'detail' | 'outcome'>) => void = () => {}, user = ''): Promise<Response> {
  let params: Awaited<ReturnType<typeof chatParamsFromRequest>>;
  try {
    params = await chatParamsFromRequest(req);
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
  const props = params.forwardedProps as { model?: string; system?: string; reasoning?: unknown };
  const model = modelInfo(props.model);
  const report = (outcome: string) => record({ name: model.id, detail: model.provider, outcome });

  let adapter;
  if (model.provider === 'openai') {
    const auth = req.headers.get('Authorization');
    const personal = auth?.startsWith(OPENAI_AUTH_SCHEME) && auth.slice(OPENAI_AUTH_SCHEME.length).trim();
    const key = personal || env.OPENAI_API_KEY;
    if (!key) {
      report('key_required');
      return runError(params, `${model.label} needs an OpenAI API key. Add yours in Settings → AI, or pick a Workers AI model.`, 'key_required');
    }
    adapter = new SageOpenAI({
      apiKey: OPENAI_PLACEHOLDER, baseURL: 'https://api.openai.com/v1',
      fetch: openAIFetch(key, personal ? undefined : reserve), strictFallbackWarning: false,
    }, model.id as Parameters<typeof createOpenaiChat>[0]);
  } else if (model.provider === 'anthropic') {
    const personal = req.headers.get(ANTHROPIC_KEY_HEADER);
    const key = personal || env.ANTHROPIC_API_KEY;
    if (!key) {
      report('key_required');
      return runError(params, `${model.label} needs an Anthropic API key. Add yours in Settings → AI, or pick a Workers AI model.`, 'key_required');
    }
    adapter = createAnthropicChat(model.id as Parameters<typeof createAnthropicChat>[0], key, personal ? {} : {
      fetch: (input, init) => meteredRequest(reserve, () => fetch(input, init)),
    });
  } else {
    if (!env.AI) {
      report('model_unavailable');
      return runError(params, `${model.label} runs on Workers AI, which this server doesn't have. Pick an OpenAI or Claude model in Settings → AI, with your own key, to use the agent here.`, 'model_unavailable');
    }
    // The adapter imports Workers types directly, while Sage uses the global binding types.
    adapter = createCloudflareText(model.id, {
      binding: workersBinding(env.AI, reserve) as unknown as CloudflareBinding,
      defaultHeaders: { 'x-session-affinity': await sessionAffinity(user, params.threadId) },
    });
  }

  try {
    const stream = chat({
      adapter,
      ...(model.provider === 'openai' && {
        reasoning: openAIReasoning(props.reasoning),
        modelOptions: { store: false, include: ['reasoning.encrypted_content'] },
      }),
      messages: params.messages,
      threadId: params.threadId,
      runId: params.runId,
      systemPrompts: props.system ? [String(props.system).slice(0, 40_000)] : [],
      // every tool is declared by the client and runs there
      tools: mergeAgentTools([], params.tools),
      agentLoopStrategy: maxIterations(24),
    });
    report('ok');
    return toServerSentEventsResponse(stream);
  } catch (e) {
    // a run that can't start still answers in the protocol: a bare 500 reads as "the agent didn't answer"
    report('start_failed');
    return runError(params, `The agent couldn't start: ${(e as Error).message}`, 'start_failed');
  }
}
