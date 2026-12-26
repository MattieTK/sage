import { Client, StreamableHTTPClientTransport, type jsonSchemaValidator, type JsonSchemaValidator } from 'mcp-events-client';
import type { ConnectedTool, ConnectedCall } from '../shared/connections';
import { sha256 } from './crypto';
import { webHosts } from './web-fetch';

export const GITHUB_MCP = 'https://api.githubcopilot.com/mcp/readonly';
export type Server = { url: string; token: string };
export class ConnectionError extends Error {}

export function endpoint(value: unknown, deployed: boolean) {
  if (value === GITHUB_MCP) return GITHUB_MCP;
  if (!deployed) throw new ConnectionError('Custom MCP servers require a deployed Worker.');
  if (typeof value !== 'string' || value.length > 512 || !/^https:\/\/[^/@?#]+(?:\/[^?#]*)?$/.test(value))
    throw new ConnectionError('Enter an HTTPS server URL without credentials, query or fragment.');
  try {
    const url = new URL(value);
    if (url.port || url.username || url.password || url.hostname === 'api.githubcopilot.com') throw new Error();
    webHosts([url.hostname], true);
    return url.href;
  } catch { throw new ConnectionError('Choose a public HTTPS server on port 443. For GitHub use the GitHub connection.'); }
}

// A server's output schema can hold a pattern that takes exponential time to match, and this runs in the directory
// that serves everyone. Results are passed on as untrusted text whatever their shape, so they're never checked against it.
const unchecked: jsonSchemaValidator = {
  getValidator<T>(): JsonSchemaValidator<T> {
    return input => ({ valid: true, data: input as T, errorMessage: undefined });
  },
};

// Every exchange gets a short-lived client. No transport, auth header or MCP
// session is shared between people. Keep bearer tokens at the exact endpoint.
export async function remoteMcp(server: Server, call?: ConnectedCall, approved?: string, beforeCall?: () => Promise<void>) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  let remaining = 1024 * 1024;
  const client = new Client({ name: 'sage', version: '1.0' }, { logger: {}, versionNegotiation: { mode: 'auto' }, jsonSchemaValidator: unchecked });
  const transport = new StreamableHTTPClientTransport(new URL(server.url), {
    requestInit: { redirect: 'manual' },
    fetch: async (input, init) => {
      const req = new Request(input, init);
      if (req.url !== server.url || req.method !== 'POST') return new Response(null, { status: 405 });
      if (server.token) req.headers.set('Authorization', 'Bearer ' + server.token);
      const res = await fetch(req, { redirect: 'manual', signal: controller.signal });
      if (!res.ok || !res.body) {
        void res.body?.cancel().catch(() => {});
        if (res.status === 401 || res.status === 403) throw new ConnectionError('Sign-in failed. Check the token or reconnect.');
        if (res.status >= 300 && res.status < 400) throw new ConnectionError('Use the final MCP URL. Redirects are blocked.');
        return new Response(null, { status: res.status });
      }
      const stream = res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, c) {
          remaining -= chunk.byteLength;
          if (remaining < 0) throw new Error('Response too large');
          c.enqueue(chunk);
        },
      }));
      return new Response(stream, { headers: res.headers, status: res.status });
    },
  });
  try {
    await client.connect(transport, { timeout: 15000, signal: controller.signal });
    const tools: ConnectedTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 8; page++) {
      const result = await client.listTools({ cursor }, { signal: controller.signal });
      for (const t of result.tools) {
        if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(t.name) || tools.some(row => row.name === t.name)) continue;
        if (server.url === GITHUB_MCP && t.annotations?.readOnlyHint === false) continue;
        const readOnly = server.url === GITHUB_MCP || t.annotations?.readOnlyHint === true;
        const version = await sha256(JSON.stringify([t.name, t.description, t.inputSchema, t.annotations]));
        tools.push({ name: t.name, description: (t.description ?? '').slice(0, 500), schema: t.inputSchema, readOnly, version });
      }
      if (!result.nextCursor) break;
      if (page === 7) throw new ConnectionError('Too many tools. Use a smaller toolset.');
      cursor = result.nextCursor;
    }
    if (!tools.length) throw new ConnectionError('This server returned no available tools.');
    const serialized = JSON.stringify(tools);
    if (server.token && serialized.includes(server.token)) throw new ConnectionError('Server reflected its credential. Disconnect it.');
    if (serialized.length > 300000) throw new ConnectionError('Choose a server with a smaller toolset.');
    if (!call) return { tools };
    // A changed description, schema or write hint requires fresh review.
    if (!approved || !tools.some(t => t.name === call.tool && t.version === approved))
      throw new ConnectionError('Tool changed. Refresh the connection and review its permissions.');
    await beforeCall?.();
    const data = await client.callTool({ name: call.tool, arguments: call.args }, { signal: controller.signal });
    const output = data.structuredContent === undefined
      ? data.content.filter(c => c.type === 'text').map(c => c.text).join('\n')
      : JSON.stringify(data.structuredContent);
    if (server.token && output.includes(server.token)) throw new ConnectionError('Server reflected its credential. Disconnect it.');
    return { tools, result: { untrusted: true, isError: !!data.isError, truncated: output.length > 12000, text: output.slice(0, 12000) } };
  } catch (e) {
    if (e instanceof ConnectionError) throw e;
    throw new ConnectionError(controller.signal.aborted ? 'MCP request timed out.' : 'MCP request failed. Check the server URL, sign-in and permissions.');
  } finally {
    controller.abort();
    clearTimeout(timeout);
    await client.close().catch(() => {});
  }
}
