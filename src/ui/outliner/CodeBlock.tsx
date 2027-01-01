// A code block as it's read: its text, or what a plugin draws for its language (a diagram, a chart). One
// component for a line of the page and for a slide, so a block looks the same in both.
import { useEffect, useRef, useState } from 'react';
import { app } from '../../client/app';
import { useObservable } from '../../client/observable';
import { pluginHost } from '../../plugins/host';
import { cx } from '../util';
import { CHART_LANG, TABLE_LANGS, parseTable } from '../../../shared/rich';
import { DataTable } from '../rich/DataTable';
import { Chart } from '../rich/Chart';

/** the renderer a plugin registered for this language, if any (re-read when plugins load or unload) */
export function useCodeRenderer(lang: string | null | undefined) {
  return useObservable(pluginHost.version, () => (lang ? pluginHost.codeRenderers.get(lang.toLowerCase()) : undefined));
}

/** what the app itself draws: a ```chart block as a chart, a ```csv, ```tsv or ```table block as a table */
export function builtinCode(lang: string | null | undefined): 'chart' | 'table' | null {
  const l = (lang ?? '').toLowerCase();
  return l === CHART_LANG ? 'chart' : TABLE_LANGS.includes(l) ? 'table' : null;
}

export function CodeBlock({ text, lang, blockId, pageId, className, interactive }: { interactive?: boolean; text: string; lang: string | null; blockId: string | null; pageId: string | null; className?: string }) {
  const renderer = useCodeRenderer(lang);
  // a plugin that draws the same language has it (it was asked to)
  const own = renderer ? null : builtinCode(lang);
  if (own === 'chart') return <Chart interactive={interactive} source={text} pageId={pageId ?? (blockId ? (app.store.block(blockId)?.pageId ?? null) : null)} />;
  const table = own === 'table' ? parseTable(text, lang) : null;
  if (table) return <DataTable table={table} />;
  if (!renderer)
    return (
      <pre className={className} data-lang={lang ?? undefined}>
        <code>{text}</code>
      </pre>
    );
  return <Rendered key={renderer.owner} text={text} lang={lang!} blockId={blockId} pageId={pageId} className={className} run={renderer.render} owner={renderer.owner} />;
}

function Rendered({ text, lang, blockId, pageId, className, run, owner }: { text: string; lang: string; blockId: string | null; pageId: string | null; className?: string; run: NonNullable<ReturnType<typeof useCodeRenderer>>['render']; owner: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = '';
    let cleanup: unknown;
    let gone = false;
    const fail = (e: unknown) => {
      if (gone) return;
      pluginHost.report(owner, e, `the ${lang} block renderer`);
      setError((e as Error)?.message ?? String(e));
    };
    try {
      const page = pageId ?? (blockId ? app.store.block(blockId)?.pageId : undefined);
      cleanup = run(el, text, { lang, blockId, record: page ? pluginHost.record(page) : null });
      setError(null);
      if (cleanup && typeof (cleanup as Promise<unknown>).then === 'function') (cleanup as Promise<unknown>).then((c) => (cleanup = c), fail);
    } catch (e) {
      fail(e);
    }
    return () => {
      gone = true;
      try {
        if (typeof cleanup === 'function') (cleanup as () => void)();
      } catch (e) {
        console.error(e);
      }
    };
  }, [text, lang, run, owner, blockId, pageId]);
  return (
    <div className={cx('code-rendered', className && className + '-rendered')} data-lang={lang}>
      <div ref={ref} />
      {/* a renderer that fails shows the source, so the block is never lost behind an error */}
      {error && (
        <>
          <pre className={className}>
            <code>{text}</code>
          </pre>
          <div className="code-render-error">Couldn’t draw this {lang} block: {error}</div>
        </>
      )}
    </div>
  );
}
