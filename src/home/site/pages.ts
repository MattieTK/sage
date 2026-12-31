// Features, use cases, comparisons and guides as standalone documents. The build writes one HTML file each
// and the dev server renders them on request. They work before Sage's code has loaded, and without any script.
import { readFileSync } from 'node:fs';
import { groups, origin, paths, repository, type Entry } from './catalogue';
import { footer, mark, menu } from './chrome';
import { features } from './content/features';
import { uses } from './content/uses';
import { comparisons } from './content/compare';
import { guides } from './content/guides';

export interface Doc {
  /** what a search result shows */
  title: string;
  description: string;
  heading: string;
  lede: string;
  figure?: string;
  body: string;
  faq?: [question: string, answer: string][];
  /** pages worth reading after this one: 'features/tasks' */
  next: string[];
  /** comparisons say when the other app was last looked at */
  checked?: string;
}

export const docs: Record<string, Doc> = Object.fromEntries(
  ([['features', features], ['use-cases', uses], ['compare', comparisons], ['guides', guides]] as const)
    .flatMap(([path, pages]) => Object.entries(pages).map(([slug, doc]) => [path + '/' + slug, doc])));

const css = () => ['site.css', 'doc.css'].map(f => readFileSync('src/home/site/' + f, 'utf8')).join('\n');
const strip = (html: string) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const attr = (s: string) => strip(s).replace(/&(?!\w+;|#)/g, '&amp;').replace(/"/g, '&quot;');
// `<` can't end the script early whatever a page says
const json = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;

export interface Options {
  /** sage.tk.gg itself, with its terms and privacy policy */
  hosted?: boolean;
  /** the address of a font file, by its file name in @fontsource */
  font?: (file: string) => string;
}
const inPackage = (file: string) => `/node_modules/${file.startsWith('newsreader') ? '@fontsource-variable/newsreader' : '@fontsource/space-grotesk'}/files/${file}`;
export const fonts = [
  ['Newsreader Variable', '200 800', 'normal', 'newsreader-latin-standard-normal.woff2'],
  ['Newsreader Variable', '200 800', 'italic', 'newsreader-latin-standard-italic.woff2'],
  ...[400, 500, 600].map(w => ['Space Grotesk', String(w), 'normal', `space-grotesk-latin-${w}-normal.woff2`]),
] as const;

function shell({ path, title, description, main, data = [], hosted = false, font = inPackage }:
  Options & { path: string; title: string; description: string; main: string; data?: unknown[] }) {
  const url = origin + path;
  return `<!doctype html>
<html lang="en-GB"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#faf6e9">
<title>${title}</title>
<meta name="description" content="${attr(description)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="article"><meta property="og:site_name" content="Sage">
<meta property="og:title" content="${attr(title)}"><meta property="og:description" content="${attr(description)}"><meta property="og:url" content="${url}">
<link rel="icon" href="/icon.svg">
<link rel="preload" as="font" type="font/woff2" crossorigin href="${font(fonts[0][3])}">
<style>
${fonts.map(([family, weight, style, file]) => `@font-face{font-family:'${family}';font-weight:${weight};font-style:${style};font-display:swap;src:url('${font(file)}') format('woff2')}`).join('\n')}
${css()}
</style>
${data.map(json).join('\n')}
</head><body>
<a class="dc-skip" href="#main">Skip to the page</a>
<header class="dc-header"><a class="dc-brand" href="/">${mark}Sage</a><nav class="st-nav" aria-label="Sage">${menu(hosted)}</nav>
<a class="dc-github" href="${repository}">GitHub</a><a class="dc-button" href="/">Open Sage</a></header>
<main id="main">${main}</main>
<footer class="st-foot">${footer(hosted)}</footer>
</body></html>`;
}

const crumbs = (...trail: [name: string, path: string][]) => ({
  '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: trail.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: origin + path })),
});
const picture = (figure: string) => `<div class="dc-figure" aria-hidden="true">${figure.replace(/ tabindex="0"/g, '')}</div>`;
const card = (path: string, { name, blurb }: Entry, peek = false) =>
  `<a class="dc-card" href="/${path}">${peek ? `<div class="dc-peek">${picture(docs[path].figure!)}</div>` : ''}<b>${name}</b><span>${blurb}</span></a>`;
const end = `<section class="dc-end"><h2>See if it suits <em>how you think.</em></h2>
<p>The live notebook on the homepage is the real app with sample notes. Nothing you change there is saved.</p>
<div class="dc-actions"><a class="dc-button" href="/#product">Try the live notebook</a><a class="dc-button plain" href="/#write">Write your first line</a></div></section>`;

function article(path: string, options: Options) {
  const doc = docs[path];
  const group = groups.find(g => path.startsWith(g.path + '/'))!;
  const entry = group.entries.find(e => group.path + '/' + e.slug === path)!;
  const main = `<div class="dc-top${doc.figure ? '' : ' solo'}"><div>
<nav class="dc-crumbs" aria-label="Breadcrumb"><a href="/${group.path}">${group.name}</a></nav>
<h1>${doc.heading}</h1><p class="dc-lede">${doc.lede}</p>
${group.path === 'guides' ? '' : '<div class="dc-actions"><a class="dc-button" href="/#product">Try the live notebook</a><a class="dc-button plain" href="/guides/getting-started">Get started</a></div>'}
</div>${doc.figure ? picture(doc.figure) : ''}</div>
<div class="dc-body"><aside><nav aria-label="${group.name}"><h2>${group.name}</h2>${group.entries.map(e =>
    `<a href="/${group.path}/${e.slug}"${e === entry ? ' aria-current="page"' : ''}>${e.name}</a>`).join('')}</nav></aside>
<article class="dc-prose">${doc.body}
${doc.faq ? `<h2 id="questions">Questions</h2>${doc.faq.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}` : ''}
${doc.checked ? `<p class="dc-checked">Checked against each app’s own documentation on ${doc.checked}. Apps change. If something here is out of date, <a href="${repository}/issues">tell us</a> and we’ll fix it. Names belong to their owners, and Sage isn’t affiliated with any of them.</p>` : ''}
</article></div>
<section class="dc-next"><h2>Read next</h2><div class="dc-cards">${doc.next.map(p => {
    const g = groups.find(x => p.startsWith(x.path + '/'))!;
    return card(p, g.entries.find(e => g.path + '/' + e.slug === p)!);
  }).join('')}</div></section>${end}`;
  const data: unknown[] = [crumbs([group.name, '/' + group.path], [entry.name, '/' + path])];
  if (doc.faq) data.push({ '@context': 'https://schema.org', '@type': 'FAQPage',
    mainEntity: doc.faq.map(([q, a]) => ({ '@type': 'Question', name: strip(q), acceptedAnswer: { '@type': 'Answer', text: strip(a) } })) });
  return shell({ ...options, path: '/' + path, title: doc.title + ' · Sage', description: doc.description, main, data });
}

function hub(group: typeof groups[number], options: Options) {
  const main = `<div class="dc-top solo"><div><h1>${group.title}</h1><p class="dc-lede">${group.intro}</p></div></div>
<div class="dc-cards dc-hub${['', ' pairs', ' lead'][group.entries.length % 3]}">${group.entries.map(e =>
    card(group.path + '/' + e.slug, e, group.entries.every(({ slug }) => docs[group.path + '/' + slug].figure))).join('')}</div>${end}`;
  return shell({ ...options, path: '/' + group.path, title: group.title + ' · Sage', description: group.intro, main, data: [crumbs([group.name, '/' + group.path])] });
}

/** The document at `/features` or `/features/tasks`, or null when there isn't one. */
export function sitePage(path: string, options: Options = {}) {
  const at = path.replace(/^\/|(\.html)?\/?$/g, '');
  const group = groups.find(g => g.path === at);
  return group ? hub(group, options) : docs[at] ? article(at, options) : null;
}

export const sitemap = () => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${['/', ...paths, '/terms', '/privacy'].map(p => `<url><loc>${origin}${p}</loc></url>`).join('\n')}
</urlset>
`;
export const robots = `User-agent: *
Disallow: /api/
Disallow: /files/

Sitemap: ${origin}/sitemap.xml
`;
/** The same list for agents, with the address they connect to. */
export const llms = () => `# Sage

> A local-first outliner for notes, tasks and a daily journal. People and agents work in the same workspace.

- MCP server: ${origin}/mcp (OAuth, one workspace per connection)
- Agent instructions: ${origin}/api/v1/skills.md
- Source: ${repository}

${groups.map(g => `## ${g.name}\n\n${g.entries.map(e => `- [${e.name}](${origin}/${g.path}/${e.slug}): ${e.blurb}`).join('\n')}`).join('\n\n')}
`;
