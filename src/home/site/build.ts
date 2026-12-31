// How the public pages get out: rendered per request by the dev server, and written as files by the build.
import type { HtmlTagDescriptor } from 'vite';
import { origin, paths } from './catalogue';
import { footer } from './chrome';
import { fonts, llms, robots, sitemap, sitePage } from './pages';

/** what only the original site says about itself */
const extras: Record<string, () => string> = { 'sitemap.xml': sitemap, 'robots.txt': () => robots, 'llms.txt': llms };

export function serveSite(url: string, hosted: boolean) {
  const path = url.split('?')[0];
  const extra = hosted && extras[path.slice(1)];
  if (extra) return { type: path.endsWith('.xml') ? 'application/xml' : 'text/plain; charset=utf-8', source: extra() };
  const source = sitePage(path, { hosted });
  return source ? { type: 'text/html; charset=utf-8', source } : null;
}

/** `built` lists the bundle's files, where the fonts have hashed names. */
export function emitSite(built: string[], hosted: boolean) {
  const found = new Map(fonts.map(([, , , file]) => {
    const name = file.replace('.woff2', '-');
    const asset = built.find(f => f.startsWith('assets/' + name) && f.endsWith('.woff2'));
    if (!asset) throw new Error('The public pages need ' + file + ', which the homepage no longer bundles.');
    return [file as string, '/' + asset];
  }));
  return [
    ...paths.map(path => ({ fileName: path.slice(1) + '.html', source: sitePage(path, { hosted, font: file => found.get(file)! })! })),
    ...(hosted ? Object.entries(extras).map(([fileName, source]) => ({ fileName, source: source() })) : []),
  ];
}

const description = 'An outliner for notes, tasks and a daily journal that works offline. Your AI agents can read and write it too, and you can check and undo what they do.';
/** The app's own document is the homepage's too, so it carries what a search engine or a link preview needs. */
export function headTags(): HtmlTagDescriptor[] {
  const meta = (attrs: Record<string, string>): HtmlTagDescriptor => ({ tag: 'meta', attrs });
  return [
    meta({ name: 'description', content: description }),
    { tag: 'link', attrs: { rel: 'canonical', href: origin + '/' } },
    meta({ property: 'og:type', content: 'website' }), meta({ property: 'og:site_name', content: 'Sage' }),
    meta({ property: 'og:title', content: 'Sage: a notebook for you and your agents' }),
    meta({ property: 'og:description', content: description }), meta({ property: 'og:url', content: origin + '/' }),
    { tag: 'noscript', injectTo: 'body', children: `<h1>Sage: a notebook for you and your agents</h1><p>${description}</p><p>The app needs JavaScript. These pages don’t:</p>${footer(false)}` },
  ];
}
