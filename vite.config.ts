import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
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
    server.middlewares.use((req, res, next) => {
      if (hosted) {
        const path = req.url?.split('?')[0];
        const page = legalPages.find(p => path === '/' + p || path === '/' + p + '.html' || path === '/' + p + '/');
        if (page) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.end(legalPage(page));
        }
      }
      if (demoAsset(req.method, req.url ?? '', req.headers))
        res.setHeader('Access-Control-Allow-Origin', '*');
      next();
    });
  },
  transformIndexHtml: {
    order: 'post',
    handler(html, ctx) {
      if (!home) return;
      if (ctx.filename.endsWith('/demo.html')) return ctx.server ? demoImports(html) : undefined;
      return [{ tag: 'meta', attrs: { name: 'description', content: 'Write linked notes offline, plan your day and schedule agents to work in your workspace. Use hosted Sage or run it on your own Cloudflare account.' } }];
    },
  },
  generateBundle() {
    if (this.environment.name !== 'client') return;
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
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD }) });
  },
};

export default defineConfig({
  server: { host: '0.0.0.0', allowedHosts: ['.ts.net'] },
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
