import { Parser } from 'htmlparser2';
import { GITHUB_HOSTS, webRequest } from '../shared/web-access';

const MAX_BYTES = 1024 * 1024;
const MAX_TEXT = 12000;

export function webHosts(input: unknown, deployed: boolean): string[] {
  if (!Array.isArray(input) || input.length > 16) throw new Error('Choose up to 16 sites.');
  const hosts = new Set<string>();
  for (const value of input) {
    const host = typeof value === 'string' ? value.trim().toLowerCase() : '';
    const labels = host.split('.');
    if (host.length > 253 || labels.length < 2 || !/^[a-z]{2,63}$/.test(labels.at(-1)!) ||
        labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
        /\.(?:local|internal|localhost|home|lan|arpa|onion)$/.test(host))
      throw new Error('Enter exact public hostnames such as api.github.com, without paths, ports or wildcards.');
    // Only deployed Workers enforce public IP ranges at connection time. Local
    // workerd must never resolve a workspace-controlled name against the LAN.
    if (!deployed && !GITHUB_HOSTS.includes(host)) throw new Error('Local development and previews allow only the GitHub preset.');
    hosts.add(host);
  }
  return [...hosts];
}

// Extract text without building a DOM or loading any subresources.
function htmlText(html: string) {
  let depth = 0;
  let skip = 0;
  let text = '';
  const blocks = /^(?:p|div|br|li|tr|td|th|h[1-6]|section|article|pre|blockquote|title)$/;
  const parser = new Parser({
    onopentag(tag, attrs) {
      if (++depth > 256) throw new Error('Page is too deeply nested. Try a text version.');
      if (skip || /^(?:script|style|noscript|svg|template|iframe)$/.test(tag) || 'hidden' in attrs || attrs['aria-hidden'] === 'true') skip++;
      else if (blocks.test(tag)) text += '\n';
    },
    onclosetag(tag) {
      depth--;
      if (skip) skip--;
      else if (blocks.test(tag)) text += '\n';
    },
    ontext(chunk) { if (!skip) text += chunk; },
  });
  parser.end(html);
  return text.replace(/[^\S\n]+/g, ' ').replace(/ *(?:\n *)+/g, '\n').trim();
}

async function readBody(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BYTES) {
      void reader.cancel().catch(() => {});
      throw new Error('Response exceeded 1 MiB. Request a smaller page or use pagination.');
    }
    text += decoder.decode(value, { stream: true });
  }
}

function selectFields(text: string, fields: string[]) {
  const select = (v: unknown) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Expected a JSON object or a list of objects.');
    return Object.fromEntries(fields.filter(k => Object.hasOwn(v, k)).map(k => [k, (v as Record<string, unknown>)[k]]));
  };
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error('The site did not return valid JSON.'); }
  if (Array.isArray(data) && data.length > 1000) throw new Error('Request a smaller page of up to 1000 records.');
  return JSON.stringify(Array.isArray(data) ? data.map(select) : select(data));
}

export async function fetchWeb(args: Record<string, unknown>, allowed: string[], deployed: boolean, reserve: () => void) {
  const { url, fields } = webRequest(args);
  const hosts = webHosts(allowed, deployed);
  if (!hosts.length) throw new Error('Web access is off. Ask the workspace owner to allow sites in Settings → Agents & API → Web access.');
  let target: URL;
  try { target = new URL(url); } catch { throw new Error('Invalid URL.'); }
  if (target.protocol !== 'https:' || target.port || target.username || target.password || !/^https:\/\/[^/@?#]+(?:[/?#]|$)/i.test(url))
    throw new Error('Use HTTPS without credentials or a custom port.');
  if (!hosts.includes(target.hostname)) throw new Error('Site not allowed. Allowed sites: ' + hosts.join(', '));
  target.hash = '';
  reserve();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    // Construct a fresh request. Never forward incoming cookies, auth or caller headers.
    const response = await fetch(target.href, {
      method: 'GET', redirect: 'manual', signal: controller.signal,
      headers: { 'User-Agent': 'Sage-Web-Fetch/1.0', Accept: 'application/json, text/html, text/plain, text/markdown, application/xml, */*;q=0.1' },
    });
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
    const json = type === 'application/json' || type.endsWith('+json');
    const html = type === 'text/html' || type === 'application/xhtml+xml';
    if (!response.ok || !(json || html || type.startsWith('text/') || type === 'application/xml' || type.endsWith('+xml'))) {
      void response.body?.cancel().catch(() => {});
      if (response.status >= 300 && response.status < 400) throw new Error('Redirect refused. Request the final allowed HTTPS URL directly.');
      if (!response.ok) throw new Error('Site returned HTTP ' + response.status + '. Only public pages are available.');
      throw new Error('Unsupported response. Request HTML, text, JSON or XML.');
    }
    const body = await readBody(response);
    const text = fields ? selectFields(body, fields) : html ? htmlText(body) : body;
    return { url: target.href, status: response.status, contentType: type, untrusted: true, truncated: text.length > MAX_TEXT, text: text.slice(0, MAX_TEXT) };
  } catch (e) {
    if (controller.signal.aborted) throw new Error('Web request timed out after 10 seconds.');
    if (e instanceof TypeError) throw new Error('Could not reach this site. Check the URL and try again.');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
