import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { todayIso } from '../shared/dates';
import { HLC } from '../shared/hlc';
import { checkQuery } from '../shared/query';
import { seedWorkspace } from '../shared/seed';
import { Store } from '../shared/store';
import type { Member } from '../shared/types';
import { Workspace } from '../shared/workspace';
import { emitSite, headTags, serveSite } from '../src/home/site/build';
import { groups, origin, paths, repository } from '../src/home/site/catalogue';
import { footer, menu } from '../src/home/site/chrome';
import { docs, fonts, llms, sitemap, sitePage } from '../src/home/site/pages';

const pages = Object.fromEntries(paths.map(p => [p, sitePage(p, { hosted: true })!]));
const text = (html: string) => html.replace(/<(style|script)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map(m => m[1]);

it('has a document for every link in the menus, and a link for every document', () => {
  expect(Object.keys(docs).sort()).toEqual(groups.flatMap(g => g.entries.map(e => g.path + '/' + e.slug)).sort());
  for (const [path, html] of Object.entries(pages)) expect(html, path).toMatch(/^<!doctype html>/);
  expect(sitePage('/compare/nothing')).toBeNull();
  expect(sitePage('/')).toBeNull();
  for (const variant of ['/features/', '/features.html', '/features/tasks/', '/features/tasks.html']) expect(sitePage(variant), variant).not.toBeNull();
});

it('only links to places that exist', () => {
  const home = readdirSync('src/home').filter(f => f.endsWith('.tsx')).map(f => readFileSync('src/home/' + f, 'utf8')).join('\n');
  const own = new Set([...paths, '/', '/terms', '/privacy', '/icon.svg']);
  for (const [path, html] of [...Object.entries(pages), ['menu', menu(true) + footer(true)] as const]) for (const href of hrefs(html)) {
    if (href.startsWith(origin + '/')) expect(own, path).toContain(href.slice(origin.length));
    else if (/^https:/.test(href) || href.startsWith('/node_modules/')) continue;
    else if (href.startsWith('#')) expect(html, path).toContain(`id="${href.slice(1)}"`);
    else if (href.startsWith('/#')) expect(home.includes(`id="${href.slice(2)}"`), `${path} → ${href}`).toBe(true);
    else expect(own, path).toContain(href);
  }
  for (const doc of Object.values(docs)) for (const next of doc.next) expect(docs).toHaveProperty([next]);
});

it('gives each page its own title, description and one main heading', () => {
  const titles = new Set<string>(), descriptions = new Set<string>();
  for (const [path, html] of Object.entries(pages)) {
    const title = /<title>(.*?)<\/title>/.exec(html)![1];
    const description = /<meta name="description" content="(.*?)">/.exec(html)![1];
    // search results cut these at about 60 and 160 characters
    expect(title.length, `${path}: ${title}`).toBeLessThanOrEqual(66);
    expect(description.length, `${path}: ${description}`).toBeLessThanOrEqual(165);
    expect(html.match(/<h1/g), path).toHaveLength(1);
    expect(html, path).toContain(`<link rel="canonical" href="${origin}${path}">`);
    titles.add(title); descriptions.add(description);
    for (const [, data] of html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)) expect(() => JSON.parse(data)).not.toThrow();
  }
  expect(titles.size).toBe(paths.length);
  expect(descriptions.size).toBe(paths.length);
});

it('quotes searches that Sage can run', () => {
  const quoted = Object.entries(docs).flatMap(([path, doc]) => {
    const html = doc.body + (doc.figure ?? '') + (doc.faq ?? []).flat().join(' ');
    return [...html.matchAll(/<code>([^<]*(?:<(?!\/code)[^<]*)*)<\/code>|\{\{query ([^}]+)\}\}/g)].map(m => [path, text(m[1] ?? m[2]).trim()]);
  }).filter(([, q]) => /^(@\w|\(@)/.test(q) && !/=$|^@(friday|next |\d|\S*[/-]\d)/.test(q));
  expect(quoted.length).toBeGreaterThan(15);
  const members: Member[] = [{ id: 'u1', name: 'Ada Lovelace', handle: 'ada', role: 'owner' }];
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => members);
  seedWorkspace(ws, 'tutorial');
  seedWorkspace(ws, 'sample');
  const ctx = { store, members, me: 'u1', today: todayIso(), vars: { currentpage: store.livePages()[0].id } };
  for (const [path, q] of quoted) expect(checkQuery(q, ctx), `${path}: ${q}`).toBeNull();
});

it('writes files with the fonts the bundle already has', () => {
  const built = fonts.map(([, , , file]) => 'assets/' + file.replace('.woff2', '-Ab12_x-9.woff2'));
  const files = emitSite(built, true);
  expect(files.map(f => f.fileName)).toEqual([...paths.map(p => p.slice(1) + '.html'), 'sitemap.xml', 'robots.txt', 'llms.txt']);
  const page = files.find(f => f.fileName === 'compare/logseq.html')!.source;
  expect(page).not.toContain('node_modules');
  for (const file of built) expect(page).toContain(`url('/${file}')`);
  expect(() => emitSite([], true)).toThrow('newsreader-latin-standard-normal.woff2');
  // Somebody else's copy has no terms, no operator and no sitemap for sage.tk.gg.
  const own = emitSite(built, false);
  expect(own.map(f => f.fileName)).not.toContain('sitemap.xml');
  expect(own.map(f => f.source).join()).not.toMatch(/href="\/(terms|privacy)"|is run by/);
});

it('lists every page for search engines and agents', () => {
  for (const path of paths) expect(sitemap()).toContain(`<loc>${origin}${path}</loc>`);
  for (const g of groups) for (const e of g.entries) expect(llms()).toContain(`${origin}/${g.path}/${e.slug})`);
  expect(serveSite('/robots.txt', true)).toMatchObject({ type: 'text/plain; charset=utf-8' });
  expect(serveSite('/robots.txt', false)).toBeNull();
  expect(serveSite('/tasks', true)).toBeNull();
  expect(JSON.stringify(headTags())).toContain('/compare/obsidian');
});

it('needs no script and gives the source only as the public repository', () => {
  for (const [path, html] of Object.entries(pages)) {
    expect(html.replace(/<script type="application\/ld\+json">/g, ''), path).not.toContain('<script');
    expect(html, path).not.toMatch(/sage-private|previews\.sage|\son\w+=/);
    // Decorative figures are hidden from assistive technology, so nothing inside may take the focus.
    for (const [, figure] of html.matchAll(/<div class="dc-figure" aria-hidden="true">([\s\S]*?)<\/div>\s*<\/div>\s*<div class="dc-body">/g)) expect(figure, path).not.toContain('tabindex');
  }
  expect(repository).toBe('https://github.com/MattieTK/sage');
});
