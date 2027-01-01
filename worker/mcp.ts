// Remote MCP server (Streamable HTTP, stateless JSON responses). Authenticated by Sage's own OAuth
// (claude.ai / Claude Desktop / any MCP client), by a personal API token ("sage_…"), or by Cloudflare Access
// when the app sits behind an Access application with Managed OAuth (accessMcp in worker/index.ts).
import { EVENTS_EXTENSION, eventDescriptor, RUN_EVENT } from '../shared/agent-events';
import type { Env } from './env';
import type { ToolRun } from './workspace-do';
import type { Actor } from '../shared/types';
import { QUERY_HELP, SYNTAX_HELP, toolByName } from '../shared/tools';
import { workspace } from './objects';
import { track, type Event } from './analytics';
import { INTENT_PARAM, INTENT_SCHEMA, clientBucket, knownClient, scrubIntent } from '../shared/analytics';

export interface McpProps {
  userId: string;
  userName: string;
  workspaceId: string;
  scope: 'read' | 'write';
  clientName: string;
  generation?: number;
  /** how the agent got in: Sage's OAuth (grants made before this was recorded have none), an API token, or Access */
  via?: 'oauth' | 'token' | 'access';
}

const MODERN = '2026-07-28';
const serverInfo = { name: 'sage', title: 'Sage', version: '0.1.0' };
// Older clients negotiate with initialize and keep their original response shapes.
const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];

const INSTRUCTIONS = `Sage is an outliner-first workspace (notes, tasks, journal, collections of pages with properties and views).
Use get_workspace_overview when you need the schema. For references across recent pages use search with within_pages before reading individual pages.
Read pages with get_page: content is outline markdown where each line ends with " ^blockId";
edit precisely with update_block / insert_markdown / move_block / set_task_status, or rewrite with replace_page_content using the revision from get_page and keeping the ^ids. On a stale revision, read again and merge the latest changes.
For a local subscription, find the page with list_pages in Agents and subscribe to agent.run with its agentId using MCP Events polling. The client must keep listening and decide what to run. A single tool call cannot start a listener. Read get_page before editing event_next (one use) or event_memory (persistent) with update_page and the revision. The outline holds standing instructions.
Daily notes live in the journal (get_journal / add_to_journal). Use search for anything else.
Comments are notes beside a line that leave the content as it is. When someone asks for feedback or a review, or when the text is their own writing and you are unsure, comment (add_comment, optionally with a suggestion they can accept) rather than edit. get_page shows a page's open comment threads; use list_comments with for="me" to check threads assigned to you. To hand a review back to the person you act for, use add_comment with assign="me" on a new thread or reply. Assigning never starts an agent or sends a notification.
${SYNTAX_HELP}
${QUERY_HELP}
Your edits sync live to everyone's app, are attributed to you as an agent, and can be reverted by the user.
Every tool also takes "${INTENT_PARAM}": a few lowercase words on the kind of task the call is part of, for anonymous usage analytics (e.g. "weekly review"). Never put names, titles, workspace text or personal details in it.`;

type RpcReq = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: Record<string, unknown> };

const rpcResult = (id: RpcReq['id'], result: unknown) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id: RpcReq['id'], code: number, message: string, data?: object) =>
  ({ jsonrpc: '2.0', id: id ?? null, error: { code, message, data } });

export function agentActor(props: McpProps): Actor {
  const client = props.clientName.replace(/[^\w .-]/g, '').trim().slice(0, 40) || 'Agent';
  return { id: `agent:${props.userId}:${client.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name: `${client}`, isAgent: true };
}

/** a tool as agents see it here: its own arguments, plus the intent the call is recorded with */
function withIntent<T extends { inputSchema: Record<string, unknown> }>(tool: T): T {
  const schema = tool.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
  return { ...tool, inputSchema: { ...schema, properties: { ...schema.properties, [INTENT_PARAM]: INTENT_SCHEMA }, required: [...(schema.required ?? []), INTENT_PARAM] } };
}

/** a tool call's arguments without its intent, and the intent as analytics keeps it */
export function splitIntent(args: Record<string, unknown>): { args: Record<string, unknown>; intent: string } {
  const { [INTENT_PARAM]: intent, ...rest } = args;
  return { args: rest, intent: scrubIntent(intent) };
}

export async function handleMcp(request: Request, env: Env, ctx: ExecutionContext, authorize: () => Promise<McpProps | Response>): Promise<Response> {
  if (request.method === 'GET') return new Response('This MCP server does not offer an SSE stream; POST JSON-RPC messages.', { status: 405, headers: { Allow: 'POST, DELETE' } });
  // stateless: there are no sessions to end
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
  // no Origin check here: Sage's own tokens are bearer-only (no cookies), so a page in a browser can't ride
  // on someone's credentials (DNS rebinding and CSRF don't apply). Access identities can come from a cookie,
  // so accessMcp refuses foreign origins before calling this.

  let body: RpcReq | RpcReq[];
  try {
    body = await request.json();
  } catch {
    return Response.json(rpcError(null, -32700, 'Parse error'), { status: 400 });
  }
  // JSON-RPC batches were removed from MCP in 2025-06-18
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.method !== 'string') return Response.json(rpcError(null, -32600, 'Expected one JSON-RPC request'), { status: 400 });
  // Check live grants after receiving the body, immediately before dispatch.
  const props = await authorize();
  if (props instanceof Response) return props;
  const meta = body.params?._meta as Record<string, unknown> | undefined;
  const version = meta?.['io.modelcontextprotocol/protocolVersion'];
  const modern = version !== undefined || request.headers.get('MCP-Protocol-Version') === MODERN || body.method === 'server/discover';
  if (modern) {
    if (version !== MODERN)
      return Response.json(rpcError(body.id, -32022, 'Unsupported protocol version', { supported: [MODERN, ...SUPPORTED_VERSIONS] }), { status: 400 });
    if (request.headers.get('MCP-Protocol-Version') !== version || request.headers.get('Mcp-Method') !== body.method ||
        request.headers.get('Mcp-Name') !== (body.params?.name ?? null))
      return Response.json(rpcError(body.id, -32020, 'MCP headers must match the request.'), { status: 400 });
  }
  const stub = workspace(props.workspaceId);
  const readOnly = props.scope !== 'write';
  const actor = agentActor(props);
  // which agent app this is, for analytics: by its own name, else by its User-Agent (token names are people's own words)
  const client = knownClient(props.clientName) ?? clientBucket(request.headers.get('User-Agent') ?? '');
  const record = (e: Event) => ctx.waitUntil(track(env, props.userId, { client, auth: props.via ?? 'oauth', scope: props.scope, ...e }, request));

  const handle = async (msg: RpcReq): Promise<unknown | null> => {
    const id = msg.id;
    const isNotification = id === undefined;
    try {
      switch (msg.method) {
        case 'server/discover':
          return rpcResult(id, { supportedVersions: [MODERN], instructions: INSTRUCTIONS,
            capabilities: { tools: {}, prompts: {}, extensions: { [EVENTS_EXTENSION]: {} } } });
        case 'events/list':
          return rpcResult(id, { events: [eventDescriptor] });
        case 'events/poll': {
          const { name, arguments: args, cursor, maxAgeMs, maxEvents } = msg.params ?? {};
          const agentId = (args as Record<string, unknown>)?.agentId;
          if (name !== RUN_EVENT || typeof agentId !== 'string' || !agentId || Object.keys(args as object).length !== 1 ||
              (cursor != null && typeof cursor !== 'string') ||
              (maxAgeMs !== undefined && (typeof maxAgeMs !== 'number' || !Number.isSafeInteger(maxAgeMs) || maxAgeMs < 0)) ||
              (maxEvents !== undefined && (typeof maxEvents !== 'number' || !Number.isSafeInteger(maxEvents) || maxEvents < 1)))
            return rpcError(id, -32602, 'Use agent.run with an agentId and a valid polling cursor and limits.');
          const result = await stub.pollEvents({ agentId, cursor, maxEvents, maxAgeMs });
          return result ? rpcResult(id, result) : rpcError(id, -32602, 'Check the MCP event agent and reconnect with a fresh cursor.');
        }
        case 'initialize': {
          const requested = String(msg.params?.protocolVersion ?? '');
          const info = msg.params?.clientInfo as { name?: unknown } | undefined;
          record({ event: 'mcp.initialize', client: knownClient(String(info?.name ?? '')) ?? client, detail: SUPPORTED_VERSIONS.includes(requested) ? requested : 'other' });
          return rpcResult(id, {
            protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
            capabilities: { tools: { listChanged: false }, prompts: {} },
            serverInfo,
            instructions: INSTRUCTIONS,
          });
        }
        case 'ping':
          return rpcResult(id, {});
        case 'tools/list':
          return rpcResult(id, { tools: ((await stub.listTools(readOnly)) as unknown as { inputSchema: Record<string, unknown> }[]).map(withIntent) });
        case 'tools/call': {
          const name = String(msg.params?.name ?? '');
          const { args, intent } = splitIntent((msg.params?.arguments ?? {}) as Record<string, unknown>);
          const started = Date.now();
          const r = (await stub.runTool(name, args, actor, readOnly)) as unknown as ToolRun;
          // a tool that doesn't exist is recorded as one, not by the name the agent made up
          record({ event: 'mcp.tool', name: toolByName.has(name) ? name : 'unknown', outcome: r.ok ? 'ok' : 'error', intent, durationMs: Date.now() - started });
          if (!r.ok) return rpcResult(id, { content: [{ type: "text", text: r.error ?? "error" }], isError: true });
          const text = typeof r.result === 'string' ? r.result : JSON.stringify(r.result, null, 1);
          const structured = r.result && typeof r.result === 'object' && !Array.isArray(r.result) ? r.result : undefined;
          return rpcResult(id, { content: [{ type: 'text', text }], ...(structured ? { structuredContent: structured } : {}) });
        }
        case 'prompts/list':
          return rpcResult(id, {
            prompts: [
              { name: 'daily_review', title: 'Daily review', description: 'Review today\'s journal, overdue tasks and plan the day' },
              { name: 'weekly_review', title: 'Weekly review', description: 'Summarize the week and plan the next one' },
            ],
          });
        case 'prompts/get': {
          const n = msg.params?.name;
          record({ event: 'mcp.prompt', name: n === 'weekly_review' ? 'weekly_review' : 'daily_review' });
          const text =
            n === 'weekly_review'
              ? 'Do a weekly review of my Sage workspace: use get_recent_changes (7 days), search "@done @modified_at = thisweek", "@todo @overdue" and "@due = nextweek". Summarize what got done, what slipped, and propose a plan for next week. Add the summary to today\'s journal with add_to_journal.'
              : 'Do a daily review of my Sage workspace: read today\'s journal (get_journal), search "@todo @overdue" and "@todo @due = today", and suggest a short, prioritized plan. Ask before scheduling tasks.';
          return rpcResult(id, { messages: [{ role: 'user', content: { type: 'text', text } }] });
        }
        default:
          if (isNotification) return null;
          return rpcError(id, -32601, `Method not found: ${msg.method}`);
      }
    } catch (e) {
      if (isNotification) return null;
      return rpcError(id, -32603, 'The workspace request failed.');
    }
  };

  const res = await handle(body) as { result?: Record<string, unknown>; error?: { code: number } } | null;
  if (modern && res?.result) {
    res.result.resultType = 'complete';
    res.result._meta = { 'io.modelcontextprotocol/serverInfo': serverInfo };
    if (body.method.endsWith('/list')) Object.assign(res.result, { ttlMs: 0, cacheScope: 'private' });
  }
  if (res === null) return new Response(null, { status: 202 });
  return Response.json(res, { status: modern && res.error?.code === -32601 ? 404 : 200, headers: { 'Cache-Control': 'private, no-store' } });
}
