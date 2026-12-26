// Development only. The built demo loads its bundles from /assets/ instead.
type Headers = Record<string, string | string[] | undefined>;

export function demoAsset(method: string | undefined, url: string, headers: Headers) {
  if (method !== 'GET' || headers.origin !== 'null') return false;
  const path = url.split('?')[0];
  if (!/^\/(src|shared|node_modules|@vite|@react-refresh|@id)(\/|$)/.test(path) &&
      path !== '/skills/sage-create-tool/SKILL.md') return false;

  const dest = headers['sec-fetch-dest'];
  if (dest !== undefined) return dest === 'script' || dest === 'style' || dest === 'font';

  // Browsers omit Fetch Metadata over plain HTTP on a tailnet. Module imports
  // still identify this dev server as their referrer. Font requests do not.
  const { host, referer } = headers;
  if (host && typeof referer === 'string' &&
      (referer.startsWith(`http://${host}/`) || referer.startsWith(`https://${host}/`))) return true;
  return /^\/node_modules\/@(fontsource|tabler)\/(?:[\w-]+\/)+[\w-]+\.woff2?$/.test(path);
}

// An opaque frame strips the referrer from external script tags. Start these
// two imports from the document, after Vite has added its client and timestamps.
export function demoImports(html: string) {
  return html.replace(
    /<script type="module" src="(\/@vite\/client|\/src\/home\/frame\.tsx(?:\?t=\d+)?)"><\/script>/g,
    '<script type="module">import "$1";</script>',
  );
}
