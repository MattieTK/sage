// One slide, drawn at a fixed logical size and scaled to wherever it's shown: the stage, a thumbnail, the
// speaker's preview, a printed page. Because the size it's laid out at never changes, a slide looks the same
// in all of them, and its text is fitted once: as large as the layout allows while everything is on the slide.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Deck, Slide, SlideLine } from '../../../shared/slides';
import { flagByStatus } from '../../../shared/types';
import { buildScope } from '../../../shared/calc';
import { app } from '../../client/app';
import { Observable, useData, useObservable } from '../../client/observable';
import { useFile } from '../../client/uploads';
import { InlineContext, InlineText } from '../outliner/Inline';
import { CodeBlock } from '../outliner/CodeBlock';
import { DataTable } from '../rich/DataTable';
import { SlideArtifact } from '../rich/ArtifactView';
import { cx } from '../util';
import { pluginLayouts, type LayoutContext, type LayoutRender } from './themes';

/** the size a slide is laid out at, in CSS pixels before scaling */
export interface Shape {
  w: number;
  h: number;
}

/** 16:9, the shape of a projector, a shared screen and a printed slide */
export const WIDE: Shape = { w: 1280, h: 720 };

/**
 * The shape for a window: 16:9 on anything wider than it is tall. On a phone held upright a 16:9 slide would
 * be a strip across the middle, so the slide takes the screen's own shape (down to 9:16) and its layouts
 * stack instead of sitting side by side.
 */
export function shapeFor(width: number, height: number): Shape {
  if (!width || !height || width >= height) return WIDE;
  return { w: 720, h: Math.round(Math.min(1280, Math.max(720, (720 * height) / width))) };
}

// ---------------- fitting text ----------------

const MIN_FIT = 0.5;
/** how far past its normal size a layout's text may grow when there's little of it */
const MAX_FIT: Record<string, number> = { bullets: 1.2, split: 1.15, code: 1.15, fact: 1, quote: 1, statement: 1, section: 1, title: 1, image: 1, gallery: 1 };

const fits = new WeakMap<Slide, Map<string, number>>();
/** fonts arriving change every measurement: slides fit again when they have */
const fontsLoaded = new Observable(0);
if (typeof document !== 'undefined' && document.fonts) {
  void document.fonts.ready.then(() => fontsLoaded.set((v) => v + 1));
  document.fonts.addEventListener?.('loadingdone', () => fontsLoaded.set((v) => v + 1));
}

/** the largest size at which nothing runs off the slide; false when even the smallest doesn't hold it */
function fit(slideEl: HTMLElement, pad: HTMLElement, max: number): { fit: number; ok: boolean } {
  const ok = () => {
    if (pad.scrollHeight > pad.clientHeight + 1 || pad.scrollWidth > pad.clientWidth + 1) return false;
    for (const pre of pad.querySelectorAll<HTMLElement>('.sl-code, .sl-fit-w')) if (pre.scrollWidth > pre.clientWidth + 1) return false;
    return true;
  };
  const set = (f: number) => slideEl.style.setProperty('--fit', f.toFixed(3));
  set(max);
  if (ok()) return { fit: max, ok: true };
  set(MIN_FIT);
  if (!ok()) return { fit: MIN_FIT, ok: false };
  let lo = MIN_FIT;
  let hi = max;
  for (let i = 0; i < 6; i++) {
    const mid = (lo + hi) / 2;
    set(mid);
    if (ok()) lo = mid;
    else hi = mid;
  }
  set(lo);
  return { fit: lo, ok: true };
}

function useFit(slide: Slide, shape: Shape, theme: string) {
  const slideRef = useRef<HTMLDivElement>(null);
  const padRef = useRef<HTMLDivElement>(null);
  const fonts = useObservable(fontsLoaded);
  // content that arrives later (an image without a recorded size, a plugin's drawing) asks for another fit
  const [late, setLate] = useState(0);
  const settled = useRef('');
  const fitted = useRef(0);
  useLayoutEffect(() => {
    const el = slideRef.current;
    const pad = padRef.current;
    if (!el || !pad) return;
    const key = `${shape.w}x${shape.h}|${theme}|${fonts}`;
    let byKey = fits.get(slide);
    if (!byKey) fits.set(slide, (byKey = new Map()));
    // content that arrived after the last fit (an image, a plugin's drawing) is measured again, and what's
    // remembered is replaced, so the next place this slide is drawn doesn't start from the stale size
    const known = late === fitted.current ? byKey.get(key) : undefined;
    fitted.current = late;
    let over = false;
    if (known !== undefined) el.style.setProperty('--fit', Math.abs(known).toFixed(3)), (over = known < 0);
    else {
      const r = fit(el, pad, MAX_FIT[slide.layout] ?? 1);
      over = !r.ok;
      // a slide that can't be fitted is remembered as such (negative), so it isn't measured again each time
      byKey.set(key, r.ok ? r.fit : -r.fit);
    }
    pad.classList.toggle('over', over);
    settled.current = `${pad.scrollWidth}x${pad.scrollHeight}`;
  }, [slide, shape.w, shape.h, theme, fonts, late]);
  useEffect(() => {
    const pad = padRef.current;
    const flow = pad?.firstElementChild;
    const win = pad?.ownerDocument.defaultView;
    if (!pad || !flow || !win) return;
    // the observer belongs to the window the slide is in: one made in the opener sees nothing in a popup
    const ro = new win.ResizeObserver(() => {
      if (`${pad.scrollWidth}x${pad.scrollHeight}` !== settled.current) setLate((n) => n + 1);
    });
    ro.observe(flow);
    // an image arriving changes what's inside without changing the size of a layout that fills the slide
    const loaded = () => setLate((n) => n + 1);
    pad.addEventListener('load', loaded, true);
    return () => {
      ro.disconnect();
      pad.removeEventListener('load', loaded, true);
    };
  }, [slide]);
  return { slideRef, padRef };
}

// ---------------- the slide ----------------

interface SlideProps {
  deck: Deck;
  slide: Slide;
  /** its place in the deck, from 0 */
  index: number;
  /** how many of its lines are revealed; omit to show them all */
  step?: number;
  /** how wide it's shown, in CSS pixels */
  width: number;
  shape?: Shape;
  /** shown to an audience (rather than a thumbnail, a preview or a printed page) */
  live?: boolean;
  theme: string;
  className?: string;
}

export function SlideView({ deck, slide, index, step, width, shape = WIDE, live = false, theme, className }: SlideProps) {
  const { slideRef, padRef } = useFit(slide, shape, theme);
  const scale = width / shape.w;
  const shown = step ?? slide.steps;
  const layouts = useObservable(pluginLayouts, (l) => l.map);
  const custom = layouts.get(slide.layout);
  const known = custom ? 'custom' : slide.layout in MAX_FIT ? slide.layout : 'bullets';
  const title = slide.title ? plainTitle(slide.title) : null;
  return (
    <div className={cx('slide-frame', className)} style={{ width, height: shape.h * scale }}>
      <div
        ref={slideRef}
        className={cx('slide', 'layout-' + known, shape.h > shape.w && 'tall', deck.doc && 'doc')}
        data-layout={slide.layout}
        data-slide={slide.id}
        role="group"
        aria-roledescription="slide"
        aria-label={`Slide ${index + 1} of ${deck.slides.length}${title ? ': ' + title : ''}`}
        style={{ width: shape.w, height: shape.h, transform: `scale(${scale})` }}
      >
        <div className="slide-pad" ref={padRef}>
          {custom ? <PluginLayout render={custom.render} owner={custom.owner} ctx={{ slide, deck, index, step: shown, live }} /> : <Content deck={deck} slide={slide} layout={known} step={shown} live={live} />}
        </div>
        {slide.layout !== 'title' && <div className="slide-no" aria-hidden="true">{index + 1}</div>}
      </div>
    </div>
  );
}

const plainTitle = (md: string) => md.replace(/[*_`=~[\]]/g, '').trim();

function Content({ deck, slide, layout, step, live }: { deck: Deck; slide: Slide; layout: string; step: number; live: boolean }) {
  // calculations on a slide read the page's own values, as they do on the page
  const calcTexts = useData(app.store, () => app.store.blocksOfPage(deck.pageId).flatMap((b) => (b.text?.includes('`') ? [b.text] : [])), [deck.pageId]);
  const scope = useMemo(() => (calcTexts.length ? buildScope(calcTexts) : undefined), [calcTexts]);
  const inline = useMemo(() => ({ depth: 0, calc: scope, pageId: deck.pageId }), [scope, deck.pageId]);
  const ctx: LineCtx = { step, doc: deck.doc, live };
  const head = (big = false) => <Head slide={slide} big={big} />;
  let body: ReactNode;
  switch (layout) {
    case 'title':
      body = (
        <div className="slide-flow center">
          {deck.icon && !deck.rootId && <i aria-hidden="true" className={'ti sl-icon ' + deck.icon} />}
          {head(true)}
          <div className="sl-rule" aria-hidden="true" />
        </div>
      );
      break;
    case 'section':
      body = (
        <div className="slide-flow center">
          {head(true)}
          <div className="sl-rule" aria-hidden="true" />
        </div>
      );
      break;
    case 'statement':
      body = (
        <div className="slide-flow center">
          {slide.kicker && <div className="sl-kicker">{slide.kicker}</div>}
          <p className="sl-statement">
            <InlineText text={slide.title ?? ''} />
          </p>
        </div>
      );
      break;
    case 'fact':
      body = (
        <div className="slide-flow center">
          {slide.kicker && <div className="sl-kicker">{slide.kicker}</div>}
          <div className="sl-figure sl-fit-w">
            <InlineText text={slide.title ?? ''} />
          </div>
          <Lines lines={slide.lines} depth={0} ctx={{ ...ctx, plain: true }} />
        </div>
      );
      break;
    case 'quote': {
      const q = slide.lines[0];
      body = (
        <div className="slide-flow center">
          {slide.title ? head() : slide.kicker && <div className="sl-kicker">{slide.kicker}</div>}
          <blockquote className="sl-quote">
            <InlineText text={q?.text ?? ''} />
          </blockquote>
          {q?.children.length ? (
            <div className="sl-source">
              {q.children.map((c) => (
                <div key={c.id}>
                  <InlineText text={c.text} />
                </div>
              ))}
            </div>
          ) : null}
        </div>
      );
      break;
    }
    case 'image':
      body = (
        <div className="slide-flow fill">
          {head()}
          <Picture line={slide.images[0]} live={live} />
        </div>
      );
      break;
    case 'gallery':
      body = (
        <div className="slide-flow fill">
          {head()}
          <div className="sl-grid" style={{ ['--n' as string]: Math.ceil(Math.sqrt(slide.images.length)) } as CSSProperties}>
            {slide.images.map((im) => (
              <Picture key={im.id} line={im} live={live} />
            ))}
          </div>
        </div>
      );
      break;
    case 'split':
      body = (
        <div className="slide-flow fill sl-split">
          <div className="sl-side">
            <div className="sl-side-flow">
              {head()}
              <Lines lines={slide.lines} depth={0} ctx={ctx} />
            </div>
          </div>
          <div className={cx('sl-media', slide.images.length > 1 && 'many')} style={{ ['--n' as string]: Math.ceil(Math.sqrt(slide.images.length)) } as CSSProperties}>
            {slide.images.map((im) => (
              <Picture key={im.id} line={im} live={live} />
            ))}
          </div>
        </div>
      );
      break;
    default:
      body = (
        <div className={cx('slide-flow', !slide.title && 'center')}>
          {head()}
          <Lines lines={slide.lines} depth={0} ctx={ctx} />
        </div>
      );
  }
  return <InlineContext.Provider value={inline}>{body}</InlineContext.Provider>;
}

function Head({ slide, big }: { slide: Slide; big: boolean }) {
  if (!slide.title && !slide.kicker) return null;
  return (
    <header className={cx('sl-head', big && 'big')}>
      {slide.kicker && <div className="sl-kicker">{slide.kicker}</div>}
      {slide.title && (
        <h2 className="sl-title">
          <InlineText text={slide.title} />
          {slide.part && (
            <span className="sl-part" aria-label={`part ${slide.part[0]} of ${slide.part[1]}`}>
              {slide.part[0]}/{slide.part[1]}
            </span>
          )}
        </h2>
      )}
    </header>
  );
}

// ---------------- lines ----------------

interface LineCtx {
  step: number;
  /** shown to an audience: players load and play here, and nowhere else the slide is drawn */
  live: boolean;
  /** the page is a document: top-level lines are paragraphs */
  doc: boolean;
  /** no bullets at the top level (the lines under a figure) */
  plain?: boolean;
}

function Lines({ lines, depth, ctx }: { lines: SlideLine[]; depth: number; ctx: LineCtx }) {
  if (!lines.length) return null;
  return (
    <ul className={cx('sl-lines', 'd' + Math.min(depth, 3), depth === 0 && (ctx.doc || ctx.plain) && 'bare')}>
      {lines.map((l, i) => (
        // by place as well as by line: something embedded twice is on the slide twice
        <Line key={l.id + ':' + i} l={l} depth={depth} ctx={ctx} />
      ))}
    </ul>
  );
}

const BLOCKS = new Set(['code', 'image', 'file', 'artifact', 'quote', 'callout', 'heading']);

function Line({ l, depth, ctx }: { l: SlideLine; depth: number; ctx: LineCtx }) {
  const later = l.step > ctx.step;
  // a table, a player or something a plugin draws is a block of its own, with no bullet
  const block = BLOCKS.has(l.type) || !!l.table || !!l.media || !!l.widget || !!l.quiet;
  const flag = l.type === 'task' && !block ? flagByStatus(l.status) : null;
  const done = l.status === 'done';
  const canceled = l.status === 'canceled';
  let mark: ReactNode = null;
  if (flag)
    mark = (
      <span className={cx('sl-check', done && 'done', canceled && 'canceled', flag && !done && !canceled && flag.status !== 'todo' && 'flag')} style={{ ['--flag' as string]: flag?.color } as CSSProperties} role="img" aria-label={flag?.label ?? 'To do'}>
        {done ? <i aria-hidden="true" className="ti ti-check" /> : canceled ? <i aria-hidden="true" className="ti ti-x" /> : flag?.icon ? <i aria-hidden="true" className={'ti ' + flag.icon} /> : null}
      </span>
    );
  else if (l.type === 'numbered' && !block) mark = <span className="sl-num">{l.number ?? 1}.</span>;
  else if (!block) mark = <span className="sl-dot" aria-hidden="true" />;
  let text: ReactNode;
  if (l.table) text = <DataTable table={l.table} />;
  else if (l.media) text = <Picture line={l} inline live={ctx.live} />;
  else
    switch (l.type) {
      case 'code':
        text = <CodeBlock interactive={app.demo && ctx.live} className="sl-code" text={l.text} lang={l.lang ?? null} blockId={l.id} pageId={null} />;
        break;
      case 'file':
      text = (
        <a className="sl-file ext-link" href={l.url ?? '#'} target="_blank" rel="noreferrer noopener">
          <i aria-hidden="true" className="ti ti-paperclip" /> {l.text || 'File'}
        </a>
      );
      break;
      case 'artifact':
        text = <SlideArtifact title={l.text} html={l.html ?? ''} live={ctx.live} />;
        break;
    default:
      text = l.text ? <InlineText text={l.text} /> : null;
    }
  return (
    <li className={cx('sl-line', 't-' + l.type, block && 'block', l.widget && 'sl-widget', l.quiet && 'quiet', (done || canceled) && !block && 'closed', l.type === 'callout' && 'c-' + (l.lang ?? 'note'), later && 'later')} aria-hidden={later || undefined}>
      {mark && <span className="sl-mark">{mark}</span>}
      <div className={cx('sl-text', l.type === 'heading' && 'h' + Math.min(l.level ?? 1, 3))}>{text}</div>
      {l.children.length > 0 && <Lines lines={l.children} depth={depth + 1} ctx={{ ...ctx, plain: false }} />}
    </li>
  );
}

/**
 * A picture, a video, a sound or a framed page, held to the box its place gives it. A player only loads and
 * plays where the slide is shown to an audience: a thumbnail, the speaker's preview and a printed page show
 * a still. An image's description is for screen readers, not a caption: on a pasted image it's a file name.
 */
function Picture({ line, inline, live }: { line: SlideLine; inline?: boolean; live?: boolean }) {
  if (line.type === 'artifact' && line.html) return <SlideArtifact title={line.text} html={line.html} live={!!live} />;
  const media = line.media ?? { kind: 'image' as const, src: line.url ?? '' };
  const { src, elsewhere } = useFile(media.src);
  const ratio = line.w && line.h ? `${line.w} / ${line.h}` : undefined;
  const cls = cx('sl-pic', 'k-' + media.kind, inline && 'inline');
  if (elsewhere || !src)
    return (
      <div className={cx(cls, 'pending')}>
        <i aria-hidden="true" className="ti ti-cloud-upload" /> {elsewhere ? 'This file is still uploading from another device' : 'Nothing to show'}
      </div>
    );
  const label = line.text || media.label || '';
  if (media.kind === 'image')
    return (
      <figure className={cls}>
        <img src={src} alt={line.text || ''} draggable={false} decoding="async" style={inline && ratio ? { aspectRatio: ratio } : undefined} />
      </figure>
    );
  if (media.kind === 'audio')
    return (
      <figure className={cls}>
        {live ? <audio src={src} controls preload="metadata" data-play="media" aria-label={label || 'Audio'} /> : <span className="sl-still"><i aria-hidden="true" className="ti ti-volume" /> {label || 'Audio'}</span>}
      </figure>
    );
  if (media.kind === 'video')
    return (
      <figure className={cls}>
        {/* off the stage it's the same element without its controls: its first frame, and nothing to play */}
        <video src={src} controls={live} playsInline preload="metadata" muted={!live} data-play={live ? 'media' : undefined} aria-label={label || 'Video'} />
        {!live && <i aria-hidden="true" className="ti ti-player-play-filled sl-play" />}
      </figure>
    );
  // a player or a page from somewhere else, in a frame. One of the app's own pages is never framed: a frame
  // that could reach back into the app would be the app, with whatever the page author put in it
  const own = (() => {
    try {
      return new URL(src, location.href).origin === location.origin;
    } catch {
      return true;
    }
  })();
  if (!live || own)
    return (
      <figure className={cls}>
        <div className="sl-frame still">
          {media.poster ? <img src={media.poster} alt="" draggable={false} /> : null}
          <span className="sl-still">
            <i aria-hidden="true" className={'ti ' + (media.kind === 'frame' ? 'ti-world' : 'ti-player-play-filled')} /> {own ? 'A page of this app can’t be shown in a frame' : label}
          </span>
        </div>
      </figure>
    );
  return (
    <figure className={cls}>
      <div className="sl-frame">
        <iframe
          src={src}
          title={label || 'Embedded page'}
          data-play={media.kind}
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin"
          // a page from anywhere runs as itself, in its own box: it can't reach the app or move the window
          sandbox={media.kind === 'frame' ? 'allow-scripts allow-same-origin allow-forms allow-popups allow-presentation' : undefined}
        />
      </div>
    </figure>
  );
}

// ---------------- plugin layouts ----------------

function PluginLayout({ render, owner, ctx }: { render: LayoutRender; owner: string; ctx: LayoutContext }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = '';
    let cleanup: void | (() => void);
    try {
      cleanup = render(el, ctx);
      setError(null);
    } catch (e) {
      console.error(`[plugin ${owner}] slide layout`, e);
      setError((e as Error).message);
    }
    return () => {
      try {
        if (typeof cleanup === 'function') cleanup();
      } catch (e) {
        console.error(e);
      }
    };
  }, [render, ctx.slide, ctx.deck, ctx.index, ctx.step, ctx.live]);
  return (
    <div className="slide-flow fill">
      <div ref={ref} className="sl-custom" />
      {error && <div className="sl-error">This slide’s layout (“{ctx.slide.layout}”) failed: {error}</div>}
    </div>
  );
}
