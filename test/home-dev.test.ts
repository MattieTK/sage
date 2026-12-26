import { expect, it } from 'vitest';
import { demoAsset, demoImports } from '../src/home/dev';

const host = 'example.ts.net:5173';
const sandbox = { origin: 'null', host };
const local = { ...sandbox, referer: 'http://' + host + '/' };

it('loads the sandbox on a tailnet over HTTP without Fetch Metadata', () => {
  for (const path of ['/@vite/client', '/@react-refresh', '/src/home/frame.tsx?t=123', '/shared/identity.ts', '/skills/sage-create-tool/SKILL.md?raw']) {
    expect(demoAsset('GET', path, local)).toBe(true);
    expect(demoAsset('GET', path, { ...sandbox, 'sec-fetch-dest': 'script' })).toBe(true);
    expect(demoAsset('GET', path, sandbox)).toBe(false);
  }
  expect(demoAsset('GET', '/node_modules/@tabler/icons-webfont/dist/fonts/tabler-icons.woff2?v3', sandbox)).toBe(true);
  expect(demoAsset('GET', '/node_modules/@fontsource/space-grotesk/files/space-grotesk-latin-500-normal.woff2', sandbox)).toBe(true);
});

it('keeps unrelated requests outside the demo exception', () => {
  const script = '/src/home/frame.tsx';
  expect(demoAsset('GET', '/api/account', local)).toBe(false);
  expect(demoAsset('GET', '/node_modules/other/unknown.woff2', sandbox)).toBe(false);
  expect(demoAsset('GET', script, { ...local, origin: 'https://other.example' })).toBe(false);
  expect(demoAsset('GET', script, { ...local, referer: 'http://example.ts.net:51730/' })).toBe(false);
  expect(demoAsset('GET', script, { ...local, 'sec-fetch-dest': 'empty' })).toBe(false);
  expect(demoAsset('POST', script, local)).toBe(false);
});

it('starts the Vite client and sandbox via imports and leaves built scripts alone', () => {
  const tag = (url: string) => `<script type="module" src="${url}"></script>`;
  for (const url of ['/@vite/client', '/src/home/frame.tsx', '/src/home/frame.tsx?t=123']) {
    expect(demoImports(tag(url))).toBe(`<script type="module">import "${url}";</script>`);
  }
  expect(demoImports(tag('/assets/demo.js'))).toBe(tag('/assets/demo.js'));
});
