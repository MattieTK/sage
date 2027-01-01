import { readFileSync } from 'node:fs';
import { defineConfig, runnerImport, type Plugin, type Rolldown } from 'vite';
import { readInstance } from './config/instance.ts';
import { demoAsset, demoImports } from './src/home/dev.ts';
import { distributionNotices, hostedSite, legalPage, legalPages } from './src/home/legal/index.ts';
import react from '@vitejs/plugin-react';
import { cloudflare } from '@cloudflare/vite-plugin';

// Which build this is. The app carries it (__SAGE_BUILD__) and the deployment serves it (/version.json), so a
// tab left open across a deploy can tell it's running old code (src/client/version.ts). Workers Builds gives the
// commit; a build anywhere else gets the time it was made.
const BUILD = process.env.WORKERS_CI_COMMIT_SHA?.slice(0, 12) || Date.now().toString(36);

const site = readInstance();
const namespace = site?.compatibility?.namespace ?? 'sage';
const home = site?.deployment === 'public' || process.env.SAGE_DEV_HOME === 'on';

const hosted = site ? hostedSite(site) : home;

// The public pages are loaded when they're needed. Imported here, their words would be part of the config, and
// the dev server would restart on every edit.
const publicPages = async () =>
  (await runnerImport<typeof import('./src/home/site/build.ts')>('./src/home/site/build.ts', { configFile: false, logLevel: 'error' })).module;

/** What Sage's own page can load, now or later, for the Android app to keep on the phone (src/app/keep.ts). The homepage isn't part of it. */
function appFiles(bundle: Rolldown.OutputBundle): string[] {
  const files = new Set<string>();
  const visit = (name: string) => {
    const chunk = bundle[name];
    if (chunk?.type !== 'chunk' || files.has(name) || chunk.facadeModuleId?.includes('/src/home/')) return;
    files.add(name);
    for (const f of [...(chunk.viteMetadata?.importedCss ?? []), ...(chunk.viteMetadata?.importedAssets ?? [])]) files.add(f);
    [...chunk.imports, ...chunk.dynamicImports].forEach(visit);
  };
  for (const chunk of Object.values(bundle)) if (chunk.type === 'chunk' && chunk.isEntry && chunk.facadeModuleId?.endsWith('/index.html')) visit(chunk.fileName);
  // phones read woff2, and fetch another script's letters when they meet them
  return [...files].filter((f) => !/\.(woff|ttf)$|-(vietnamese|cyrillic|greek)/.test(f)).map((f) => '/' + f).sort();
}

const notices: Plugin = {
  name: 'sage-licenses',
  generateBundle: {
    order: 'post',
    handler(_, bundle) {
      if (this.environment.name !== 'client') return;
      const report = bundle['licenses.txt'];
      if (report?.type !== 'asset' || typeof report.source !== 'string') throw new Error('Missing Vite licence report.');
      report.source = distributionNotices(report.source);
    },
  },
};

const versionFile: Plugin = {
  name: 'sage-version',
  configureServer(server) {
    if (!home) return;
    // An opaque sandbox requests the frontend modules with Origin: null.
    server.middlewares.use(async (req, res, next) => {
      if (hosted) {
        const path = req.url?.split('?')[0];
        const page = legalPages.find(p => path === '/' + p || path === '/' + p + '.html' || path === '/' + p + '/');
        if (page) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.end(legalPage(page));
        }
      }
      if (/^\/(features|use-cases|compare|guides|sitemap|robots|llms)\b/.test(req.url ?? '')) try {
        const file = (await publicPages()).serveSite(req.url!, hosted);
        if (file) {
          res.setHeader('Content-Type', file.type);
          return res.end(file.source);
        }
      } catch (e) {
        return next(e);
      }
      if (demoAsset(req.method, req.url ?? '', req.headers))
        res.setHeader('Access-Control-Allow-Origin', '*');
      next();
    });
  },
  transformIndexHtml: {
    order: 'post',
    async handler(html, ctx) {
      if (!home) return;
      if (ctx.filename.endsWith('/demo.html')) return ctx.server ? demoImports(html) : undefined;
      return (await publicPages()).headTags();
    },
  },
  async generateBundle(_, bundle) {
    if (this.environment.name !== 'client') return;
    if (home) for (const file of (await publicPages()).emitSite(Object.keys(bundle), hosted)) this.emitFile({ type: 'asset', ...file });
    if (hosted) for (const page of legalPages)
      this.emitFile({ type: 'asset', fileName: page + '.html', source: legalPage(page, { includeLicences: true }) });
    // The standalone service worker opens the same replica and cache as the client.
    const sw = readFileSync('scripts/sw.js', 'utf8');
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: `const __SAGE_NAMESPACE__ = ${JSON.stringify(namespace)};\n` + sw });
    const headers = `/*
  Content-Security-Policy: frame-ancestors 'self'; object-src 'none'; base-uri 'self'
  X-Frame-Options: SAMEORIGIN
  X-Content-Type-Options: nosniff
  Referrer-Policy: same-origin
`;
    this.emitFile({ type: 'asset', fileName: '_headers', source: headers + (home ? '/assets/*\n  Access-Control-Allow-Origin: *\n' : '') });
    this.emitFile({ type: 'asset', fileName: 'offline.json', source: JSON.stringify({ build: BUILD, files: appFiles(bundle) }) });
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD }) });
  },
};

export default defineConfig({
  // (building the Android app writes pages of its own, which aren't the site's)
  server: { host: '0.0.0.0', allowedHosts: ['.ts.net'], watch: { ignored: ['**/android/**'] } },
  environments: {
    client: {
      build: {
        license: { fileName: 'licenses.txt' },
        ...(home ? { rolldownOptions: { input: ['index.html', 'demo.html'] } } : {}),
      },
    },
  },
  define: {
    __SAGE_HOSTED__: JSON.stringify(hosted),
    __SAGE_HOME__: JSON.stringify(home), __SAGE_BUILD__: JSON.stringify(BUILD),
    __SAGE_NAMESPACE__: JSON.stringify(namespace),
    __SAGE_TOKEN_PREFIX__: JSON.stringify(site?.compatibility?.tokenPrefix ?? ''),
  },
  plugins: [react(), cloudflare(), versionFile, notices],
});
