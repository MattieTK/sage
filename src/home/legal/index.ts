import { readFileSync } from 'node:fs';

// Vite collects JS module licences. CSS fonts and inline artwork need their own notices.
export function distributionNotices(dependencies: string) {
  const fonts = ['@fontsource/jetbrains-mono', '@fontsource/space-grotesk',
    '@fontsource-variable/newsreader', '@tabler/icons-webfont'];
  return [
    '# Sage\n\n' + readFileSync('LICENSE', 'utf8'),
    dependencies,
    ...fonts.map(pkg => {
      const dir = 'node_modules/' + pkg;
      const { version } = JSON.parse(readFileSync(dir + '/package.json', 'utf8'));
      return '## ' + pkg + ' - ' + version + '\n\n' + readFileSync(dir + '/LICENSE', 'utf8');
    }),
    '## Anthropic icon in Settings\n\n' +
      'From https://github.com/simple-icons/simple-icons/blob/develop/icons/anthropic.svg\n' +
      'Simple Icons publishes its collection under CC0 1.0 Universal (https://github.com/simple-icons/simple-icons/blob/develop/LICENSE.md).\n' +
      'Brand rights remain with the respective owners. See https://github.com/simple-icons/simple-icons/blob/develop/DISCLAIMER.md',
  ].join('\n\n');
}

// Emit standalone documents so people can read them before loading Sage or signing in.
const titles = { privacy: 'Privacy Policy', terms: 'Terms of Service' };
export const legalPages = Object.keys(titles) as (keyof typeof titles)[];

export function hostedSite(site?: { deployment: string; host: string; compatibility?: unknown }) {
  return !!site?.compatibility && site.deployment === 'public' && site.host === 'sage.tk.gg';
}

export function legalPage(page: keyof typeof titles, { includeLicences = false } = {}) {
  const title = titles[page];
  const other = page === 'privacy' ? 'terms' : 'privacy';
  return `<!doctype html>
<html lang="en-GB"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${title} · Sage</title>
<link rel="icon" href="/icon.svg">
<style>
  body { margin: 0; background: #fffef8; color: #182f25; font: 1.05rem/1.65 system-ui, sans-serif; }
  main, nav { max-width: 42rem; margin: auto; padding: 1.5rem 6%; }
  header { background: #faf6e9; }
  nav { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 1rem; }
  a { color: #28573e; text-underline-offset: .18em; }
  a:hover { text-decoration-thickness: 2px; }
  header a:first-child { display: flex; align-items: center; gap: .4rem; font: bold 1.8rem Georgia, serif; text-decoration: none; }
  h1, h2 { font: 500 clamp(2.4rem, 7vw, 3.5rem)/1.1 Georgia, serif; letter-spacing: -.03em; margin: 2rem 0 .6rem; }
  h2 { font-size: 1.75rem; }
  li + li { margin-top: .6rem; }
  time, nav { font-size: .94rem; color: #526055; }
  footer { border-top: 1px solid #dedfd3; margin-top: 1.5rem; }
</style></head>
<body><header><nav><a href="/"><img alt="" src="/icon.svg" width="32" height="32">Sage</a><a href="/${other}">${titles[other]}</a></nav></header>
<main>
<h1>${title}</h1>
<time datetime="2026-12-25">Last updated 25 December 2026</time>
<p>Matt Taylor operates the hosted Sage service at <a href="/">sage.tk.gg</a> from the United Kingdom. Contact <a href="mailto:matt@tk.gg">matt@tk.gg</a>.</p>
${readFileSync('src/home/legal/' + page + '.html', 'utf8')}
</main>
<footer><nav><a href="/">Back to Sage</a>${includeLicences ? '<a href="/licenses.txt">Software licences</a>' : ''}<a href="/${other}">${titles[other]}</a></nav></footer></body></html>`;
}
