import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { parseInline, linkMarkdown, type Inline as Node } from '../../../shared/inline';
import { parseCalc, formatCalc, type CalcScope } from '../../../shared/calc';
import { dateClass, dateLabel, mentionLabel, blockRefLabel } from './tokens';
import { app } from '../../client/app';
import { pluginHost } from '../../plugins/host';
import { setPluginMacroLookup } from './tokens';
import { isMac } from '../util';
import { openChip, openChipMenu, openLinkMenu, openTagMenu, inAppPath, type Chip, type ChipTarget } from './chips';
import { removeTagAt } from '../../../shared/tags';
import { byTouch } from '../../client/media';
import { pageLinkClass } from './lexical/nodes';
import { MEDIA_MACROS, macroMedia } from '../../../shared/rich';

setPluginMacroLookup((name) => pluginHost.macros.has(name));
import { Embed, LiveQuery } from './Embeds';

export interface InlineCtx {
  personal?: boolean;
  /** a model wrote this, or chose to show it (`ModelText`): nothing may load from elsewhere by being drawn */
  model?: boolean;
  calc?: CalcScope;
  pageId?: string;
  depth: number;
  /** the block being rendered (lets widgets edit their own macro) */
  blockId?: string;
  /** whether that block may be changed from here (not read-only, not a past version) */
  editable?: boolean;
}

export const InlineContext = createContext<InlineCtx>({ depth: 0 });

const stop = (e: React.MouseEvent) => {
  e.stopPropagation();
};

const chipClick = (chip: Chip, blockId?: string) => (e: React.MouseEvent<HTMLElement>) => {
  e.stopPropagation();
  openChip(chip, e, e.currentTarget, blockId);
};

/** a middle-click opens a chip in a side panel, as ⌘-click does (browsers send it as auxclick, never click) */
const chipAux = (chip: Chip) => (e: React.MouseEvent<HTMLElement>) => {
  if (e.button !== 1) return;
  e.preventDefault();
  e.stopPropagation();
  openChip(chip, e, e.currentTarget);
};

/** a right-click on a page link, date, mention or reference opens its menu (a long press on a phone is left to
    the browser, which selects) */
const chipMenu = (chip: ChipTarget['chip'], ctx: InlineCtx) => (e: React.MouseEvent<HTMLElement>) => {
  if (byTouch(e)) return;
  e.preventDefault();
  e.stopPropagation();
  openChipMenu(e, { chip, el: e.currentTarget, blockId: ctx.blockId, editable: ctx.editable });
};

export function InlineText({ text, nodes }: { text?: string; nodes?: Node[] }) {
  const ctx = useContext(InlineContext);
  const ns = nodes ?? parseInline(text ?? '');
  return <>{ns.map((n, i) => renderNode(n, i, ctx))}</>;
}

/**
 * What a model wrote, which may be what a page it read told it to write. Players, frames and plugins' macros stay
 * as text here: they load as soon as they're drawn, so an address with someone's notes in it would send them off
 * without a click. Pages and queries from this workspace still show, under the same rule (`HeldBack` in
 * Outliner.tsx), since the model may have written those lines too.
 */
export function ModelText({ text }: { text: string }) {
  const ctx = useContext(InlineContext);
  return <InlineContext.Provider value={{ ...ctx, model: true }}><InlineText text={text} /></InlineContext.Provider>;
}

function renderNode(n: Node, key: number, ctx: InlineCtx): ReactNode {
  switch (n.t) {
    case 'text':
      return (
        <span key={key} data-o={n.o}>
          {n.v}
        </span>
      );
    case 'bold':
      return <strong key={key}>{n.c.map((c, i) => renderNode(c, i, ctx))}</strong>;
    case 'italic':
      return <em key={key}>{n.c.map((c, i) => renderNode(c, i, ctx))}</em>;
    case 'strike':
      return <s key={key}>{n.c.map((c, i) => renderNode(c, i, ctx))}</s>;
    case 'mark':
      return <mark key={key}>{n.c.map((c, i) => renderNode(c, i, ctx))}</mark>;
    case 'code': {
      const calc = parseCalc(n.v);
      let result: string | null = null;
      if (calc && ctx.calc && calc.show) result = formatCalc(calc.name ? ctx.calc.value(calc.name) : ctx.calc.eval(calc.expr), ctx.calc.size);
      if (calc && !ctx.calc && calc.show) result = formatCalc(null, 0);
      return (
        <span key={key}>
          <code className="inline" data-o={n.o}>
            {n.v}
          </code>
          {result !== null && <span className="calc-result">{result}</span>}
        </span>
      );
    }
    case 'page':
      if (ctx.personal) return <span className="page-ref" key={key}>{n.alias ?? n.title}</span>;
      return <PageRef key={key} title={n.title} alias={n.alias} />;
    case 'ref':
      if (ctx.personal) return <span key={key}>(({n.id}))</span>;
      return <BlockRef key={key} id={n.id} depth={ctx.depth} />;
    case 'tag':
      if (ctx.personal) return <span className="tag" key={key}>#{n.v}</span>;
      return (
        <span key={key} className="tag" data-preview={'tag:' + n.v} onMouseDown={stop} onClick={chipClick({ t: 'tag', v: n.v })} onAuxClick={chipAux({ t: 'tag', v: n.v })} onContextMenu={tagMenu(n, ctx)}>
          #{n.v}
        </span>
      );
    case 'date': {
      if (ctx.personal) return <span key={key}>{dateLabel(n.v, n.time)}</span>;
      const chip = { t: 'date', v: n.v, time: n.time ?? null } as const;
      const canEditDate = !!ctx.blockId && ctx.editable !== false && !app.readOnly.get();
      return (
        <span
          key={key}
          className={dateClass(n.v)}
          data-preview={'date:' + n.v}
          title={canEditDate ? `${n.v} · click to change, ${isMac ? '⌘' : 'Ctrl'}-click to open the day aside` : n.v}
          onMouseDown={stop}
          onClick={chipClick(chip, canEditDate ? ctx.blockId : undefined)}
          onAuxClick={chipAux(chip)}
          onContextMenu={chipMenu(chip, ctx)}
        >
          {dateLabel(n.v, n.time)}
        </span>
      );
    }
    case 'mention': {
      const label = mentionLabel(n.v);
      if (!label) return <span key={key}>@{n.v}</span>;
      return (
        <span key={key} className="mention" onMouseDown={stop} onClick={chipClick({ t: 'mention', v: n.v })} onAuxClick={chipAux({ t: 'mention', v: n.v })} onContextMenu={chipMenu({ t: 'mention', v: n.v }, ctx)}>
          {label}
        </span>
      );
    }
    case 'link': {
      const menu = linkMenu(n, ctx);
      if (inAppPath(n.href))
        return (
          <a key={key} className="ext-link" href={n.href} onMouseDown={stop} onClick={(e) => (e.preventDefault(), chipClick({ t: 'link', href: n.href })(e))} onAuxClick={chipAux({ t: 'link', href: n.href })} onContextMenu={menu}>
            {n.label}
          </a>
        );
      // anything else is a real link, so the browser's own ways to open it (middle-click, its menu) work too
      return (
        <a key={key} className="ext-link" href={n.href} target="_blank" rel="noreferrer noopener" onMouseDown={stop} onClick={stop} onContextMenu={menu}>
          {n.href.startsWith('/files/') && <i aria-hidden="true" className="ti ti-paperclip" />}
          {n.label}
        </a>
      );
    }
    case 'macro':
      if (ctx.personal) return <span key={key}>{`{{${n.name}${n.arg ? ' ' + n.arg : ''}}}`}</span>;
      return <Macro key={key} name={n.name} arg={n.arg} ctx={ctx} />;
  }
}

/** A right-click on a link opens its menu (a long press on a phone is left to the browser, which selects).
    Editing rewrites the link where it sits in the block's text, checked first in case the text has changed. */
function linkMenu(n: Extract<Node, { t: 'link' }>, ctx: InlineCtx) {
  return (e: React.MouseEvent<HTMLElement>) => {
    if (byTouch(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const blockId = ctx.blockId;
    const change =
      blockId && ctx.editable
        ? (next: { label: string; href: string } | null) => {
            const text = app.store.block(blockId)?.text ?? '';
            const was = parseInline(text.slice(n.o, n.o + n.n));
            if (was.length !== 1 || was[0].t !== 'link' || was[0].href !== n.href || was[0].label !== n.label) return;
            const rep = next ? linkMarkdown(next.label, next.href) : n.label;
            app.ws.updateBlock(blockId, { text: text.slice(0, n.o) + rep + text.slice(n.o + n.n) });
          }
        : undefined;
    openLinkMenu(e, { label: n.label, href: n.href, el: e.currentTarget, change });
  };
}

/** How a `[[link]]` looks: to a live page (quieter when it's archived), to one in the trash (it still opens there), or to none yet. The
    editor's link node asks the same (`pageLinkClass` in lexical/nodes.ts), so the line looks the same open. */
export function pageRefClass(title: string) {
  const live = app.store.pageByTitle(title);
  if (live) return live.archivedAt ? 'page-ref archived' : 'page-ref';
  if (/^\d{4}-\d{2}-\d{2}$/.test(title)) return 'page-ref';
  return app.store.trashedByTitle(title) ? 'page-ref trashed' : 'page-ref missing';
}
pageLinkClass.of = pageRefClass;

/** A right-click on a tag opens its menu (a long press on a phone is left to the browser, as for a link).
    Removing it takes it out of the block's text where the parser found it, if it's still there. */
function tagMenu(n: Extract<Node, { t: 'tag' }>, ctx: InlineCtx) {
  return (e: React.MouseEvent<HTMLElement>) => {
    if (byTouch(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const blockId = ctx.blockId;
    const remove =
      blockId && ctx.editable
        ? () => {
            const text = removeTagAt(app.store.block(blockId)?.text ?? '', n);
            if (text !== null) app.ws.updateBlock(blockId, { text });
          }
        : undefined;
    openTagMenu(e, { tag: n.v, el: e.currentTarget, remove });
  };
}

export function PageRef({ title, alias }: { title: string; alias?: string }) {
  const ctx = useContext(InlineContext);
  return (
    <span
      className={pageRefClass(title)}
      title={app.store.pageByTitle(title)?.archivedAt ? 'Archived' : undefined}
      data-preview={'title:' + title}
      onMouseDown={stop}
      onClick={chipClick({ t: 'page', title })}
      onAuxClick={chipAux({ t: 'page', title })}
      onContextMenu={chipMenu({ t: 'page', title }, ctx)}
    >
      {alias ?? title}
    </span>
  );
}

function BlockRef({ id }: { id: string; depth: number }) {
  const ctx = useContext(InlineContext);
  return (
    <span
      className="block-ref"
      data-preview={'ref:' + id}
      onMouseDown={stop}
      onClick={chipClick({ t: 'ref', id })}
      onAuxClick={chipAux({ t: 'ref', id })}
      onContextMenu={chipMenu({ t: 'ref', id }, ctx)}
    >
      {blockRefLabel(id)}
    </span>
  );
}

function Macro({ name, arg, ctx }: { name: string; arg: string; ctx: InlineCtx }) {
  if (name === 'embed') {
    if (ctx.depth > 2) return <span className="muted">{'{{embed}}'}</span>;
    return <Embed arg={arg} depth={ctx.depth + 1} model={ctx.model} />;
  }
  if (name === 'query') {
    if (ctx.depth > 2) return <span className="muted">{'{{query}}'}</span>;
    return <LiveQuery query={arg} depth={ctx.depth + 1} pageId={ctx.pageId} blockId={ctx.blockId} model={ctx.model} />;
  }
  const asText = <span className="muted">{`{{${name}${arg ? ' ' + arg : ''}}}`}</span>;
  if (ctx.model) return asText;
  // a player, a video or sound by its address, or a page from the web in a frame (shared/rich.ts says which)
  const media = MEDIA_MACROS.includes(name) ? macroMedia(name, arg) : null;
  if (media?.kind === 'video') return <video className="yt" src={media.src} controls playsInline preload="metadata" onMouseDown={stop} onClick={stop} />;
  if (media?.kind === 'audio') return <audio className="embed-audio" src={media.src} controls preload="metadata" onMouseDown={stop} onClick={stop} />;
  if (media) {
    // one of the app's own pages is never framed: a frame that could reach back into the app would be the app
    let own = true;
    try {
      own = new URL(media.src).origin === location.origin;
    } catch {
      /* not an address */
    }
    if (!own)
      return (
        <iframe
          className="yt"
          src={media.src.replace('enablejsapi=1&', '')}
          title={media.label ?? 'Embedded page'}
          allow="fullscreen; picture-in-picture; encrypted-media"
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox={media.kind === 'frame' ? 'allow-scripts allow-same-origin allow-forms allow-popups allow-presentation' : undefined}
          onMouseDown={stop}
        />
      );
  }
  if (pluginHost.macros.has(name)) return <PluginMacro name={name} arg={arg} pageId={ctx.pageId} />;
  return asText;
}

function PluginMacro({ name, arg, pageId }: { name: string; arg: string; pageId?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cleanup: unknown;
    const render = () => {
      if (typeof cleanup === 'function') (cleanup as () => void)();
      el.innerHTML = '';
      try {
        cleanup = pluginHost.macros.get(name)?.fn(el, arg, { record: pageId ? pluginHost.record(pageId) : null });
      } catch (e) {
        // the line says what went wrong where the macro would have been; the plugin's log keeps the rest
        el.textContent = `{{${name}}}: ${(e as Error).message}`;
        const owner = pluginHost.macros.get(name)?.owner;
        if (owner) pluginHost.report(owner, e, `the {{${name}}} macro`, { quiet: true });
      }
    };
    render();
    const off = app.store.subscribe(() => render());
    return () => {
      off();
      if (typeof cleanup === 'function') (cleanup as () => void)();
    };
  }, [name, arg, pageId]);
  return <span ref={ref} onMouseDown={stop} />;
}

/** the rendered macros of a line, shown under the editor while the line is being edited */
export function MacroPreview({ text }: { text: string }) {
  const ctx = useContext(InlineContext);
  const [debounced] = useDebouncedValue(text, { wait: 350 });
  const macros = parseInline(debounced).filter((n): n is Extract<Node, { t: 'macro' }> => n.t === 'macro');
  if (!macros.length) return null;
  return <div className="macro-preview">{macros.map((m, i) => <Macro key={i} name={m.name} arg={m.arg} ctx={ctx} />)}</div>;
}
