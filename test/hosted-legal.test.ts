import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { distributionNotices, hostedSite, legalPage, legalPages } from '../src/home/legal';
import { paths } from '../src/home/site/catalogue';
import { signInPage } from '../worker/pages';

it('credits inline artwork and every CSS package alongside the generated JS report', () => {
  const report = distributionNotices('Vite dependency report');
  expect(report).toContain(readFileSync('LICENSE', 'utf8'));
  expect(report).toContain('Vite dependency report');
  expect(report).toContain('simple-icons/simple-icons/blob/develop/icons/anthropic.svg');
  const sourceNotices = readFileSync('THIRD_PARTY_NOTICES.md', 'utf8');
  const packages = new Set<string>();
  for (const file of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.css')) continue;
    const css = readFileSync('src/' + file, 'utf8');
    for (const [, pkg] of css.matchAll(/(?:@import\s+['"]|node_modules\/)((?:@[\w-]+\/)?[\w.-]+)\//g)) {
      if (!pkg.startsWith('.')) packages.add(pkg);
    }
  }
  expect(packages).toContain('@tabler/icons-webfont');
  for (const pkg of packages) {
    const dir = 'node_modules/' + pkg;
    const { version } = JSON.parse(readFileSync(dir + '/package.json', 'utf8'));
    expect(report).toContain('## ' + pkg + ' - ' + version);
    expect(report).toContain(readFileSync(dir + '/LICENSE', 'utf8'));
    expect(sourceNotices).toContain('`' + pkg + '`');
  }
});

it('scopes hosted notices to the original public site and makes them readable without JavaScript', () => {
  const site = { deployment: 'public', host: 'sage.tk.gg', compatibility: {} };
  expect(hostedSite(site)).toBe(true);
  expect(hostedSite({ ...site, deployment: 'private' })).toBe(false);
  expect(hostedSite({ ...site, host: 'other.example.org' })).toBe(false);
  expect(hostedSite({ ...site, compatibility: undefined })).toBe(false);
  for (const page of legalPages) {
    expect(legalPage(page)).not.toContain('href="/licenses.txt"');
    const html = legalPage(page, { includeLicences: true });
    expect(html).toContain('href="/licenses.txt"');
    expect(html).toContain('Matt Taylor');
    expect(html).toContain('United Kingdom');
    expect(html).toContain('mailto:matt@tk.gg');
    expect(html).not.toContain('<script');
    expect(html).toContain('href="/' + (page === 'terms' ? 'privacy' : 'terms') + '"');
    const link = 'href="/' + page + '"';
    expect(signInPage([], '/authorize', true)).toContain(link);
    expect(signInPage([], '/authorize')).not.toContain(link);
  }
});

it('never saves standalone pages as the offline app', () => {
  const origin = 'https://example.org';
  const listeners: Record<string, (event: unknown) => void> = {};
  const respondWith = vi.fn();
  runInNewContext(readFileSync('scripts/sw.js', 'utf8'), {
    self: { addEventListener: (name: string, fn: (e: unknown) => void) => { listeners[name] = fn; } },
    URL, location: { origin }, fetch: () => new Promise(() => {}),
  });
  for (const path of ['/privacy', '/terms/', '/terms.html', '/privacy.html?test', '/demo', '/licenses.txt',
    ...paths, '/compare/', '/compare/logseq/', '/compare/logseq.html', '/guides/search?from=mail', '/sitemap.xml', '/robots.txt', '/llms.txt']) {
    listeners.fetch({ request: { method: 'GET', mode: 'navigate', url: origin + path }, respondWith });
  }
  expect(respondWith).not.toHaveBeenCalled();
  for (const path of ['/', '/features-list', '/p/compare', '/tasks']) {
    listeners.fetch({ request: { method: 'GET', mode: 'navigate', url: origin + path }, respondWith });
  }
  expect(respondWith).toHaveBeenCalledTimes(4);
});
