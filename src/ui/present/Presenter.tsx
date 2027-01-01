import { storageNamespace } from '../../../shared/identity';
// The presentation itself: the slide that's up, filling the window, with everything a talk needs around it
// and nothing in the way of it. Controls appear when the pointer moves and go when it rests. The keys are the
// ones every slide tool and every clicker uses. The speaker's view opens in a second window (drag one to the
// projector), drawn by this same component, so the two can't fall out of step.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './present.css';
import { SLIDE_RULES, type Deck, type DeckOptions, type Slide } from '../../../shared/slides';
import { app } from '../../client/app';
import { Observable, useData, useObservable } from '../../client/observable';
import { useMedia, TOUCH } from '../../client/media';
import { InlineContext, InlineText } from '../outliner/Inline';
import { cx, MOD } from '../util';
import { deckFor, goToSlide, nextGate, nextSlide, placeIn, presenting, prevSlide, restartClock, setDeckOptions, shownOptions, stopPresenting, type Presenting } from './state';
import { SlideView, WIDE, shapeFor } from './Slide';
import { BUILTIN_THEMES, deckShapers, pluginThemes, themeOf, type DeckTheme } from './themes';

// ---------------- small hooks ----------------

/** an element's size, watched from its own window (so it works in the speaker's popup too) */
function useBox<T extends HTMLElement>() {
  // the element is held in state, so the watching follows it when it's replaced (the stage gives way to the
  // speaker's view and comes back as a new element; one that's gone would report a size of nothing)
  const [el, ref] = useState<T | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const win = el?.ownerDocument.defaultView;
    if (!el || !win) return;
    const read = () => setBox((b) => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new win.ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [ref, box] as const;
}

/** the time now, to the second, while something showing it is mounted */
function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? h + ':' + String(m).padStart(2, '0') : m}:${String(s % 60).padStart(2, '0')}`;
};

/** where the pointer is on the slide (0 to 1 each way) while the laser is on; the dot is drawn wherever the slide is */
const laserAt = new Observable<{ x: number; y: number } | null>(null);

function Laser() {
  const at = useObservable(laserAt);
  if (!at) return null;
  return <span className="present-laser" style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }} aria-hidden="true" />;
}

const trackLaser = (on: boolean) =>
  on
    ? {
        onMouseMove: (e: React.MouseEvent<HTMLElement>) => {
          const r = e.currentTarget.getBoundingClientRect();
          laserAt.set({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
        },
        onMouseLeave: () => laserAt.set(null),
      }
    : {};

// ---------------- the speaker's window ----------------

/**
 * A second window this one draws into. It's the same React tree, so there's nothing to keep in step and it
 * opens at once, offline too. Its styles are copies of this window's, kept up to date as they change.
 */
function useSpeakerWindow(title: string, onKey: (e: KeyboardEvent) => void) {
  const [host, setHost] = useState<{ win: Window; el: HTMLElement } | null>(null);
  const key = useRef(onKey);
  key.current = onKey;
  // the window itself is kept apart from the state that draws into it: when the presentation ends, this
  // component is unmounting and a state update would never run, but the window still has to close
  const opened = useRef<Window | null>(null);
  const close = useCallback(() => {
    try {
      opened.current?.close();
    } catch {
      /* already gone */
    }
    opened.current = null;
    setHost(null);
  }, []);
  const open = useCallback((): boolean => {
    const win = window.open('', `${storageNamespace}-speaker`, 'popup=yes,width=1180,height=760');
    if (!win) return false;
    const doc = win.document;
    // a window left from an earlier presentation is taken over, not added to
    doc.head.innerHTML = '';
    doc.body.innerHTML = '';
    doc.title = title;
    doc.documentElement.dataset.theme = document.documentElement.dataset.theme ?? 'light';
    doc.documentElement.lang = document.documentElement.lang;
    doc.body.className = 'speaker-body';
    const el = doc.createElement('div');
    el.className = 'speaker-root';
    doc.body.appendChild(el);
    opened.current = win;
    setHost({ win, el });
    win.focus();
    return true;
  }, [title]);
  useEffect(() => {
    if (!host) return;
    const { win } = host;
    const doc = win.document;
    // styles: a copy of each sheet, added and removed as this window's are (a lazy chunk's, a plugin's)
    const copies = new Map<Node, Node>();
    const sync = () => {
      const here = [...document.head.querySelectorAll('style, link[rel="stylesheet"]')];
      for (const n of here) {
        const c = copies.get(n);
        if (c && n instanceof HTMLStyleElement && c.textContent !== n.textContent) c.textContent = n.textContent;
        if (!c) {
          const copy = doc.importNode(n, true);
          copies.set(n, copy);
          doc.head.appendChild(copy);
        }
      }
      for (const [n, c] of copies) if (!here.includes(n as Element)) (c.parentNode?.removeChild(c), copies.delete(n));
      doc.documentElement.dataset.theme = document.documentElement.dataset.theme ?? 'light';
    };
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(document.head, { childList: true, subtree: true, characterData: true });
    const themeMo = new MutationObserver(sync);
    themeMo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const down = (e: KeyboardEvent) => key.current(e);
    win.addEventListener('keydown', down, true);
    // closed by its own close button: this window goes on presenting
    const gone = () => {
      if (opened.current === win) opened.current = null;
      setHost((h) => (h?.win === win ? null : h));
    };
    win.addEventListener('pagehide', gone);
    // this window going (a reload, a closed tab) takes the speaker's with it
    const leave = () => win.close();
    window.addEventListener('pagehide', leave);
    return () => {
      mo.disconnect();
      themeMo.disconnect();
      win.removeEventListener('keydown', down, true);
      win.removeEventListener('pagehide', gone);
      window.removeEventListener('pagehide', leave);
    };
  }, [host]);
  useEffect(() => close, [close]);
  return { el: host?.el ?? null, isOpen: !!host, open, close };
}

// ---------------- the presenter ----------------

type Sheet = null | 'help' | 'options' | 'overview';

export default function Presenter() {
  const p = useObservable(presenting);
  if (!p) return null;
  return <Presentation p={p} />;
}

function Presentation({ p }: { p: Presenting }) {
  const shapers = useObservable(deckShapers, (s) => s.version);
  const deck = useData(app.store, () => deckFor(p.pageId, p.rootId, p.local), [p.pageId, p.rootId, p.local, shapers]);
  const options = useData(app.store, () => shownOptions(), [p.pageId, p.local]);
  const themes = useObservable(pluginThemes);
  const theme = useMemo(() => themeOf(deck.options.theme), [deck.options.theme, themes]);
  const index = placeIn(deck, p);
  const slide = deck.slides[index] as Slide | undefined;
  const touch = useMedia(TOUCH);

  const [sheet, setSheet] = useState<Sheet>(null);
  const [blank, setBlank] = useState<null | 'black' | 'white'>(null);
  const [notesHere, setNotesHere] = useState(false);
  const [laser, setLaser] = useState(false);
  const [jump, setJump] = useState<string | null>(null);
  const [printing, setPrinting] = useState<null | { notes: boolean }>(null);
  const [full, setFull] = useState(() => !!document.fullscreenElement);
  const [idle, setIdle] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  /** the overview's own keys, while it's open (they arrive through the one handler, from either window) */
  const overviewKey = useRef<((e: KeyboardEvent) => void) | null>(null);

  // the deck emptied under the presentation (the page's lines went, or the page did)
  const gone = !slide || !app.store.page(p.pageId) || !!app.store.page(p.pageId)?.deleted;
  useEffect(() => {
    if (gone) stopPresenting();
  }, [gone]);

  const exit = useCallback((o: { edit?: boolean } = {}) => stopPresenting({ reveal: true, edit: o.edit }), []);

  const toggleFull = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  }, []);

  // ---- keys: the same handler serves this window and the speaker's ----
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    const t = e.target as HTMLElement | null;
    const k = e.key;
    // a modifier going down is the start of some other key, not a key of its own
    if (k === 'Shift' || k === 'Control' || k === 'Alt' || k === 'Meta' || k === 'CapsLock') return;
    // nothing typed here reaches the app underneath (its palette, its undo); the browser's own keys still work
    e.stopImmediatePropagation();
    // Keep native dialog focus, scrolling and Escape inside the chart.
    if (root.current?.querySelector('.chart-details[open]')) return;
    if (e.metaKey || e.ctrlKey) {
      if (k.toLowerCase() === 'p' && !e.altKey) (e.preventDefault(), setPrinting({ notes: false }));
      return;
    }
    // a clicker's "start" button sends F5, which would reload the page
    if (k === 'F5') return e.preventDefault();
    const stop = () => e.preventDefault();
    // Escape closes what's open over the slide, wherever the focus is in it
    if (k === 'Escape' && sheet && sheet !== 'overview') return (stop(), setSheet(null), root.current?.focus({ preventScroll: true }));
    if (k === 'Escape' && jump !== null) return (stop(), setJump(null), root.current?.focus({ preventScroll: true }));
    // a field that takes typing keeps its keys; a checkbox or a button is a control like any other
    const typing = t?.closest?.('textarea, select, [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"]):not([type="button"])');
    if (typing) {
      if (k === 'Escape') (t as HTMLElement).blur();
      return;
    }
    if (blank) return (stop(), setBlank(null));
    if (jump !== null) {
      stop();
      if (/^\d$/.test(k)) setJump((jump + k).slice(0, 4));
      else if (k === 'Backspace') setJump(jump.slice(0, -1));
      else if (k === 'Enter') (jump && goToSlide(Number(jump) - 1), setJump(null));
      else setJump(null);
      return;
    }
    if (sheet === 'overview') return overviewKey.current?.(e);
    if (sheet) {
      if (k === 'Escape' || k === '?') (stop(), setSheet(null));
      return;
    }
    // a focused button takes its own Space and Enter
    const onControl = !!t?.closest?.('button, a, summary, input');
    switch (k) {
      case 'ArrowRight':
      case 'ArrowDown':
      case 'PageDown':
        return (stop(), nextSlide(e.shiftKey || e.altKey));
      case 'ArrowLeft':
      case 'ArrowUp':
      case 'PageUp':
        return (stop(), prevSlide(e.shiftKey || e.altKey));
      case ' ':
        if (onControl) return;
        return (stop(), e.shiftKey ? prevSlide() : nextSlide());
      case 'Enter':
        if (onControl) return;
        return (stop(), nextSlide());
      case 'Backspace':
        return (stop(), prevSlide());
      case 'Home':
        return (stop(), goToSlide(0));
      case 'End':
        return (stop(), goToSlide(deck.slides.length - 1));
      case 'Escape':
        return (stop(), exit());
      case '?':
        return (stop(), setSheet('help'));
      case '.':
        return (stop(), setBlank('black'));
      case ',':
        return (stop(), setBlank('white'));
    }
    if (/^\d$/.test(k)) return (stop(), setJump(k));
    switch (k.toLowerCase()) {
      case 'n':
        return (stop(), nextSlide());
      case 'p':
        return (stop(), prevSlide());
      case 'g':
        return (stop(), setJump(''));
      case 'b':
        return (stop(), setBlank('black'));
      case 'w':
        return (stop(), setBlank('white'));
      case 'f':
        return (stop(), toggleFull());
      case 'o':
        return (stop(), setSheet('overview'));
      case 'l':
        return (stop(), setLaser((v) => (v && laserAt.set(null), !v)));
      case 'e':
        return (stop(), exit({ edit: true }));
      case 's':
        stop();
        if (e.shiftKey) {
          if (speaker.isOpen) speaker.close();
          return setNotesHere((v) => !v);
        }
        return toggleSpeaker();
    }
  };
  const keyRef = useRef(onKey);
  keyRef.current = onKey;
  const speaker = useSpeakerWindow(`Speaker view · ${deck.title}`, (e) => keyRef.current(e));
  const toggleSpeaker = () => {
    if (speaker.isOpen) return speaker.close();
    if (notesHere) return setNotesHere(false);
    // a phone has no second window to open, and a blocked pop-up is no reason to go without notes
    if (touch || !speaker.open()) setNotesHere(true);
  };

  useEffect(() => {
    const down = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener('keydown', down, true);
    return () => window.removeEventListener('keydown', down, true);
  }, []);

  // ---- the window while presenting: focus, the app underneath, the screen staying on ----
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const appRoot = document.getElementById('root');
    appRoot?.setAttribute('inert', '');
    root.current?.focus({ preventScroll: true });
    const onFull = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFull);
    let lock: { release(): Promise<void> } | null = null;
    let over = false;
    const wake = () => {
      const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
      if (document.visibilityState !== 'visible' || !wl) return;
      wl.request('screen').then((l) => (over ? void l.release() : (lock = l)), () => {});
    };
    wake();
    document.addEventListener('visibilitychange', wake);
    return () => {
      over = true;
      void lock?.release().catch(() => {});
      document.removeEventListener('visibilitychange', wake);
      document.removeEventListener('fullscreenchange', onFull);
      appRoot?.removeAttribute('inert');
      laserAt.set(null);
      // however it ended (Escape, Back, the page going): full screen was for the slides
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      before?.focus?.({ preventScroll: true });
    };
  }, []);

  // ---- a video or a sound on the slide plays on the first press of Next, as a clicker expects ----
  useEffect(() => {
    nextGate.take = () => {
      for (const el of root.current?.querySelectorAll<HTMLElement>('.present-slide [data-play]') ?? []) {
        if (el.dataset.started) continue;
        el.dataset.started = '1';
        if (el instanceof HTMLMediaElement) {
          // one already playing, or played and stopped by hand, isn't started over
          if (!el.paused || el.currentTime > 0) continue;
          void el.play().catch(() => {});
          return true;
        }
        const frame = el as HTMLIFrameElement;
        const kind = el.dataset.play;
        // the players' own message formats; a framed page that isn't a player has nothing to start
        if (kind === 'youtube') frame.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), 'https://www.youtube-nocookie.com');
        else if (kind === 'vimeo') frame.contentWindow?.postMessage(JSON.stringify({ method: 'play' }), 'https://player.vimeo.com');
        else continue;
        return true;
      }
      return false;
    };
    return () => void (nextGate.take = null);
  }, []);

  // ---- controls rest when the pointer does ----
  const busy = sheet !== null || notesHere || jump !== null;
  const wakeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stir = useCallback(() => {
    setIdle(false);
    clearTimeout(wakeTimer.current);
    wakeTimer.current = setTimeout(() => setIdle(true), 2600);
  }, []);
  useEffect(() => {
    stir();
    return () => clearTimeout(wakeTimer.current);
  }, [stir, slide?.id, p.step]);

  // ---- touch: a swipe moves, a tap on a side moves, a tap in the middle shows the controls ----
  const swipe = useRef<{ x: number; y: number; t: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    if (sheet || blank || jump !== null) {
      swipe.current = null;
      return;
    }
    const t = e.touches[0];
    swipe.current = e.touches.length === 1 && !(e.target as Element).closest('.chart-hit, .chart-details') ? { x: t.clientX, y: t.clientY, t: Date.now() } : null;
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? nextSlide() : prevSlide(), e.preventDefault());
  };

  const [stageRef, box] = useBox<HTMLDivElement>();
  const shape = shapeFor(box.w, box.h);
  const width = box.w && box.h ? Math.min(box.w, (box.h * shape.w) / shape.h) : 0;

  if (!slide || !options) return null;
  const last = index === deck.slides.length - 1 && p.step >= slide.steps;
  const first = index === 0 && p.step === 0;
  const deckProps = { 'data-deck-theme': theme.id, 'data-deck-appearance': theme.appearance, style: theme.vars as React.CSSProperties | undefined };

  const view = (
    <div
      ref={root}
      className={cx('present deck', app.demo && 'garden-demo', idle && !busy && 'idle', laser && 'laser', touch && 'touch')}
      {...deckProps}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={`Presentation: ${deck.title}`}
      onMouseMove={stir}
      onPointerDown={(e) => {
        if (jump !== null && !(e.target as Element).closest('.present-jump, .present-count')) setJump(null);
      }}
      onTouchStart={(e) => (stir(), onTouchStart(e))}
      onTouchEnd={onTouchEnd}
    >
      {notesHere ? (
        <Speaker deck={deck} p={p} index={index} theme={theme} laser={laser} onClose={() => setNotesHere(false)} embedded />
      ) : (
        <div className="present-stage" ref={stageRef}>
          {width > 0 && (
            <div className="present-slide" {...trackLaser(laser)}>
              {/* a new slide is a new element: a player from the slide before doesn't carry on into this one */}
              <SlideView key={slide.id} deck={deck} slide={slide} index={index} step={p.step} width={width} shape={shape} theme={theme.id} live />
              <Laser />
            </div>
          )}
          <button className="present-edge prev" aria-label="Previous slide" disabled={first} onClick={() => prevSlide()}>
            <i aria-hidden="true" className="ti ti-chevron-left" />
          </button>
          <button className="present-edge next" aria-label="Next slide" disabled={last} onClick={() => nextSlide()}>
            <i aria-hidden="true" className="ti ti-chevron-right" />
          </button>
        </div>
      )}
      <div className="present-progress" aria-hidden="true">
        <span style={{ width: `${deck.slides.length > 1 ? (index / (deck.slides.length - 1)) * 100 : 100}%` }} />
      </div>
      <div className="present-live" aria-live="polite">
        Slide {index + 1} of {deck.slides.length}
      </div>
      <Bar
        index={index}
        count={deck.slides.length}
        first={first}
        last={last}
        full={full}
        sheet={sheet}
        notes={notesHere || speaker.isOpen}
        setSheet={setSheet}
        onSpeaker={toggleSpeaker}
        onFull={toggleFull}
        onExit={() => exit()}
        onJump={() => setJump((cur) => (cur === null ? '' : null))}
      />
      {sheet === 'options' && <Options options={options} onClose={() => setSheet(null)} onPrint={(notes) => (setSheet(null), setPrinting({ notes }))} readOnly={app.readOnly.get()} />}
      {sheet === 'overview' && <Overview deck={deck} index={index} theme={theme} keys={overviewKey} onClose={() => setSheet(null)} />}
      {sheet === 'help' && <Help onClose={() => setSheet(null)} />}
      {jump !== null && (
        <form
          className="present-jump"
          role="dialog"
          aria-label="Go to slide"
          onSubmit={(e) => {
            e.preventDefault();
            if (jump) goToSlide(Number(jump) - 1);
            setJump(null);
            root.current?.focus({ preventScroll: true });
          }}
        >
          <label htmlFor="present-jump-input">Go to slide</label>
          <input
            id="present-jump-input"
            className="present-jump-input"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            autoFocus
            value={jump}
            placeholder={String(index + 1)}
            aria-label={`Slide number (1 to ${deck.slides.length})`}
            onChange={(e) => setJump(e.target.value.replace(/\D/g, '').slice(0, 4))}
          />
          <span>of {deck.slides.length}</span>
          {/* never disabled: a disabled default button stops Enter submitting, and an empty field just closes */}
          <button type="submit" className="present-jump-go">Go</button>
          <button
            type="button"
            className="present-jump-close"
            aria-label="Close"
            onClick={() => {
              setJump(null);
              root.current?.focus({ preventScroll: true });
            }}
          >
            <i aria-hidden="true" className="ti ti-x" />
          </button>
        </form>
      )}
      {blank && <button className={cx('present-blank', blank)} aria-label="Show the slides again" onClick={() => setBlank(null)} />}
    </div>
  );
  return (
    <>
      {createPortal(view, document.body)}
      {speaker.el && createPortal(<Speaker deck={deck} p={p} index={index} theme={theme} laser={laser} onClose={speaker.close} />, speaker.el)}
      {printing && <PrintJob deck={deck} theme={theme} notes={printing.notes} onDone={() => setPrinting(null)} />}
    </>
  );
}

// ---------------- controls ----------------

interface BarProps {
  index: number;
  count: number;
  first: boolean;
  last: boolean;
  full: boolean;
  sheet: Sheet;
  notes: boolean;
  setSheet: (s: Sheet) => void;
  onSpeaker: () => void;
  onFull: () => void;
  onExit: () => void;
  onJump: () => void;
}

function Bar({ index, count, first, last, full, sheet, notes, setSheet, onSpeaker, onFull, onExit, onJump }: BarProps) {
  const btn = (label: string, icon: string, run: () => void, o: { on?: boolean; kbd?: string; disabled?: boolean; roomy?: boolean } = {}) => (
    <button className={cx('present-btn', o.on && 'on', o.roomy && 'roomy')} title={o.kbd ? `${label} (${o.kbd})` : label} aria-label={label} aria-pressed={o.on === undefined ? undefined : o.on} disabled={o.disabled} onClick={run}>
      <i aria-hidden="true" className={'ti ' + icon} />
    </button>
  );
  const toggle = (s: Exclude<Sheet, null>) => () => setSheet(sheet === s ? null : s);
  return (
    <div className="present-bar" role="toolbar" aria-label="Presentation controls">
      {btn('Previous', 'ti-chevron-left', () => prevSlide(), { kbd: '←', disabled: first })}
      <button className="present-count" title="Go to slide (type its number, then Enter)" aria-label={`Slide ${index + 1} of ${count}. Go to slide…`} onClick={onJump}>
        <b>{index + 1}</b>
        <span>/ {count}</span>
      </button>
      {btn('Next', 'ti-chevron-right', () => nextSlide(), { kbd: '→', disabled: last })}
      <span className="present-sep" aria-hidden="true" />
      {btn('All slides', 'ti-layout-grid', toggle('overview'), { kbd: 'O', on: sheet === 'overview' })}
      {btn('Speaker view', 'ti-notes', onSpeaker, { kbd: 'S', on: notes })}
      {btn('Deck options', 'ti-adjustments-horizontal', toggle('options'), { on: sheet === 'options' })}
      {document.fullscreenEnabled && btn(full ? 'Leave full screen' : 'Full screen', full ? 'ti-minimize' : 'ti-maximize', onFull, { kbd: 'F', roomy: true })}
      {btn('Keys and how slides are made', 'ti-help', toggle('help'), { kbd: '?', on: sheet === 'help', roomy: true })}
      <span className="present-sep" aria-hidden="true" />
      {btn('End presentation', 'ti-x', onExit, { kbd: 'Esc' })}
    </div>
  );
}

function Options({ options, onClose, onPrint, readOnly }: { options: DeckOptions; onClose: () => void; onPrint: (notes: boolean) => void; readOnly: boolean }) {
  const themes = [...BUILTIN_THEMES, ...useObservable(pluginThemes)];
  const check = (label: string, hint: string, key: 'steps' | 'hideDone' | 'titleSlide') => (
    <label className="present-opt">
      <input type="checkbox" checked={options[key]} onChange={(e) => setDeckOptions({ [key]: e.target.checked })} />
      <span>
        {label}
        <small>{hint}</small>
      </span>
    </label>
  );
  return (
    <>
      <div className="present-scrim clear" onMouseDown={onClose} />
      <div className="present-pop" role="dialog" aria-label="Deck options">
        <div className="present-pop-head">Theme</div>
        <div className="present-themes" role="radiogroup" aria-label="Theme">
          {themes.map((t) => (
            <button key={t.id} role="radio" aria-checked={options.theme === t.id} className={cx('present-theme deck', options.theme === t.id && 'on')} data-deck-theme={t.id} style={t.vars as React.CSSProperties | undefined} onClick={() => setDeckOptions({ theme: t.id })}>
              <span className="present-swatch" aria-hidden="true">
                Aa<i />
              </span>
              {t.name}
            </button>
          ))}
        </div>
        <div className="present-pop-head">Slides</div>
        {check('Reveal lines one at a time', 'Each press shows the next top-level line.', 'steps')}
        {check('Hide finished tasks', 'Done and cancelled tasks stay off the slides.', 'hideDone')}
        {check('Start with the page’s title', 'A title slide before the first slide.', 'titleSlide')}
        <label className="present-opt row">
          <span>
            Levels of lines on a slide
            <small>Deeper lines stay in your notes.</small>
          </span>
          <span className="present-stepper">
            <button aria-label="Fewer levels" disabled={options.depth <= 1} onClick={() => setDeckOptions({ depth: options.depth - 1 })}>
              −
            </button>
            <b>{options.depth}</b>
            <button aria-label="More levels" disabled={options.depth >= 6} onClick={() => setDeckOptions({ depth: options.depth + 1 })}>
              +
            </button>
          </span>
        </label>
        <div className="present-pop-head">Export</div>
        <div className="present-pop-row">
          <button className="present-link" onClick={() => onPrint(false)}>
            <i aria-hidden="true" className="ti ti-printer" /> Print or save as PDF <kbd>{MOD}P</kbd>
          </button>
          <button className="present-link" onClick={() => onPrint(true)}>
            <i aria-hidden="true" className="ti ti-notes" /> …with speaker notes
          </button>
        </div>
        <p className="present-pop-foot">{readOnly ? 'You can read this workspace, so these apply to this presentation only.' : 'Saved with the page, for everyone who presents it.'}</p>
      </div>
    </>
  );
}

const KEYS: [string, string][] = [
  ['→  ↓  Space  PgDn  N', 'Next'],
  ['←  ↑  ⇧Space  PgUp  P', 'Previous'],
  ['⇧→  ⇧←', 'Next or previous slide, skipping reveals'],
  ['Home  End', 'First or last slide'],
  ['1…9 then Enter', 'Go to a slide'],
  ['O', 'All slides'],
  ['S', 'Speaker view in a second window (⇧S: in this one)'],
  ['F', 'Full screen'],
  ['B  .', 'Black screen'],
  ['W  ,', 'White screen'],
  ['L', 'Laser pointer'],
  ['E', 'Stop and edit this slide’s line'],
  [`${MOD}P`, 'Print or save as PDF'],
  ['Esc', 'End the presentation'],
];

function Help({ onClose }: { onClose: () => void }) {
  return (
    <>
      <div className="present-scrim" onMouseDown={onClose} />
      <div className="present-sheet" role="dialog" aria-label="Keys and how slides are made">
        <button className="present-btn close" aria-label="Close" onClick={onClose}>
          <i aria-hidden="true" className="ti ti-x" />
        </button>
        <div className="present-cols">
          <section>
            <h3>Keys</h3>
            <dl className="present-keys">
              {KEYS.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section>
            <h3>How a page becomes slides</h3>
            <ul className="present-rules">
              {SLIDE_RULES.split('\n')
                .slice(1)
                .map((l) => (
                  <li key={l}>{l.replace(/^- /, '')}</li>
                ))}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}

// ---------------- all slides ----------------

/** a thumbnail drawn once it's near the window, so a long deck opens at once */
function Thumb({ children, width }: { children: ReactNode; width: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    const win = el?.ownerDocument.defaultView;
    if (!el || !win || seen) return;
    const io = new win.IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return (
    <div ref={ref} className="present-thumb-box" style={{ width, height: (width * WIDE.h) / WIDE.w }}>
      {seen && children}
    </div>
  );
}

function Overview({ deck, index, theme, keys, onClose }: { deck: Deck; index: number; theme: DeckTheme; keys: React.RefObject<((e: KeyboardEvent) => void) | null>; onClose: () => void }) {
  const [at, setAt] = useState(index);
  const grid = useRef<HTMLDivElement>(null);
  const [ref, box] = useBox<HTMLDivElement>();
  const cols = Math.max(1, Math.min(5, Math.floor(box.w / 250)));
  const width = box.w ? Math.floor((box.w - (cols - 1) * 20) / cols) : 0;
  const pick = (i: number) => (goToSlide(i), onClose());
  keys.current = (e: KeyboardEvent) => {
    const n = deck.slides.length;
    const to = (i: number) => (e.preventDefault(), setAt(Math.max(0, Math.min(n - 1, i))));
    if (e.key === 'ArrowRight') to(at + 1);
    else if (e.key === 'ArrowLeft') to(at - 1);
    else if (e.key === 'ArrowDown') to(at + cols);
    else if (e.key === 'ArrowUp') to(at - cols);
    else if (e.key === 'Home') to(0);
    else if (e.key === 'End') to(n - 1);
    else if (e.key === 'Enter' || e.key === ' ') {
      if ((e.target as HTMLElement | null)?.closest?.('.present-overview-head button')) return;
      e.preventDefault();
      pick(at);
    }
    else if (e.key === 'Escape' || e.key.toLowerCase() === 'o') (e.preventDefault(), onClose());
  };
  useEffect(() => () => void (keys.current = null), [keys]);
  useEffect(() => {
    grid.current?.querySelector<HTMLElement>('.present-thumb.at')?.scrollIntoView({ block: 'nearest' });
  }, [at, width]);
  return (
    <div className="present-overview" role="dialog" aria-label="All slides">
      <div className="present-overview-head">
        <b>{deck.title}</b>
        <span>
          {deck.slides.length} slide{deck.slides.length === 1 ? '' : 's'}
        </span>
        <button className="present-btn" aria-label="Close" onClick={onClose}>
          <i aria-hidden="true" className="ti ti-x" />
        </button>
      </div>
      <div className="present-overview-scroll" ref={ref}>
        <div className="present-grid deck" data-deck-theme={theme.id} data-deck-appearance={theme.appearance} style={{ ...(theme.vars as React.CSSProperties), gridTemplateColumns: `repeat(${cols}, ${width}px)` }} ref={grid} role="listbox" aria-label="Slides">
          {width > 0 &&
            deck.slides.map((s, i) => (
              <button key={s.id} role="option" aria-selected={i === at} aria-current={i === index ? 'true' : undefined} className={cx('present-thumb', i === at && 'at', i === index && 'now')} onClick={() => pick(i)} onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)}>
                <Thumb width={width}>
                  <SlideView deck={deck} slide={s} index={i} width={width} theme={theme.id} />
                </Thumb>
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}

// ---------------- the speaker's view ----------------

function Speaker({ deck, p, index, theme, laser, onClose, embedded }: { deck: Deck; p: Presenting; index: number; theme: DeckTheme; laser: boolean; onClose: () => void; embedded?: boolean }) {
  const now = useNow();
  const slide = deck.slides[index];
  const [size, setSize] = useState(() => Number(localStorage.getItem(`${storageNamespace}.deck.notes`)) || 20);
  const resize = (d: number) =>
    setSize((s) => {
      const n = Math.max(14, Math.min(40, s + d));
      localStorage.setItem(`${storageNamespace}.deck.notes`, String(n));
      return n;
    });
  const [nowRef, nowBox] = useBox<HTMLDivElement>();
  const [nextRef, nextBox] = useBox<HTMLDivElement>();
  const fitW = (b: { w: number; h: number }) => Math.floor(Math.min(b.w, (b.h * WIDE.w) / WIDE.h));
  // what the next press shows: this slide's next line, or the next slide
  const more = p.step < slide.steps;
  const next = more ? slide : (deck.slides[index + 1] as Slide | undefined);
  const inline = useMemo(() => ({ depth: 0, pageId: deck.pageId }), [deck.pageId]);
  const deckProps = { 'data-deck-theme': theme.id, 'data-deck-appearance': theme.appearance, style: theme.vars as React.CSSProperties | undefined };
  return (
    <div className={cx('speaker', embedded && 'embedded')}>
      <div className="speaker-top">
        <span className="speaker-clock" title="Time since the presentation began">
          <i aria-hidden="true" className="ti ti-clock-play" /> <b>{clock(now - p.startedAt)}</b>
        </span>
        <button className="speaker-btn" onClick={restartClock} title="Start the clock again" aria-label="Restart clock">
          <i aria-hidden="true" className="ti ti-rotate" /> <span className="wide">Restart</span>
        </button>
        <span className="speaker-spacer" />
        <span className="speaker-count">
          <b>{index + 1}</b> / {deck.slides.length}
        </span>
        <span className="speaker-spacer" />
        <span className="speaker-time">{new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
        <button className="speaker-btn" onClick={onClose} title={embedded ? 'Back to the slides (⇧S)' : 'Close the speaker view (S)'} aria-label="Close the speaker view">
          <i aria-hidden="true" className="ti ti-x" />
        </button>
      </div>
      <div className="speaker-main">
        <div className="speaker-now" ref={nowRef}>
          {nowBox.w > 0 && (
            <div className="speaker-slide deck" {...deckProps} {...trackLaser(laser)}>
              <SlideView deck={deck} slide={slide} index={index} step={p.step} width={fitW(nowBox)} theme={theme.id} />
              <Laser />
            </div>
          )}
        </div>
        <div className="speaker-side">
          <div className="speaker-label">{next ? (more ? 'Next line' : 'Next slide') : 'End of the deck'}</div>
          <div className="speaker-next" ref={nextRef}>
            {nextBox.w > 0 && next && (
              <div className="speaker-slide deck" {...deckProps}>
                <SlideView deck={deck} slide={next} index={more ? index : index + 1} step={more ? p.step + 1 : 0} width={fitW(nextBox)} theme={theme.id} />
              </div>
            )}
          </div>
          <div className="speaker-label">
            Notes
            <span className="speaker-spacer" />
            <button className="speaker-btn small" onClick={() => resize(-2)} aria-label="Smaller notes" disabled={size <= 14}>
              A−
            </button>
            <button className="speaker-btn small" onClick={() => resize(2)} aria-label="Larger notes" disabled={size >= 40}>
              A+
            </button>
          </div>
          {/* always on the speaker view's dark surface; the slide previews beside it keep the app's theme */}
          <div className="speaker-notes" data-theme="dark" style={{ fontSize: size }}>
            <InlineContext.Provider value={inline}>
              {slide.notes.map((n, i) => (
                <p key={i} style={{ paddingLeft: `${n.depth * 1.1}em` }}>
                  <InlineText text={n.text} />
                </p>
              ))}
            </InlineContext.Provider>
            {!slide.notes.length && <p className="speaker-empty">No notes for this slide. On the page, a line starting “Note:” under it, with anything under that, is shown here and kept off the slide.</p>}
            {slide.hidden > 0 && (
              <p className="speaker-empty">
                {slide.hidden} deeper line{slide.hidden === 1 ? ' isn’t' : 's aren’t'} on this slide.
              </p>
            )}
          </div>
        </div>
      </div>
      <div className="speaker-foot">
        <button className="speaker-btn" onClick={() => prevSlide()} disabled={index === 0 && p.step === 0}>
          <i aria-hidden="true" className="ti ti-chevron-left" /> Previous
        </button>
        <button className="speaker-btn primary" onClick={() => nextSlide()} disabled={!next}>
          Next <i aria-hidden="true" className="ti ti-chevron-right" />
        </button>
      </div>
    </div>
  );
}

// ---------------- print ----------------

/**
 * Every slide on a page of its own, at the size a slide is, for the browser's Print (which saves a PDF).
 * The pages are laid out off screen first, so each slide's text is fitted before the dialog opens.
 */
function PrintJob({ deck, theme, notes, onDone }: { deck: Deck; theme: DeckTheme; notes: boolean; onDone: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const html = document.documentElement;
    const page = document.createElement('style');
    page.textContent = `@page { size: ${WIDE.w}px ${WIDE.h}px; margin: 0 }`;
    document.head.appendChild(page);
    let over = false;
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    // taking the print set-up down is one thing, saying the job is done another: the effect's own cleanup
    // (which development runs once before the real mount) only does the first
    const tidy = () => {
      over = true;
      clearTimeout(giveUp);
      html.classList.remove('printing-deck');
      page.remove();
      window.removeEventListener('afterprint', done);
    };
    const done = () => {
      if (over) return;
      tidy();
      onDone();
    };
    window.addEventListener('afterprint', done);
    const imgs = [...(ref.current?.querySelectorAll('img') ?? [])];
    const ready = Promise.all([document.fonts?.ready, ...imgs.map((im) => (im.complete ? null : new Promise((r) => (im.addEventListener('load', r, { once: true }), im.addEventListener('error', r, { once: true })))))]);
    void Promise.race([ready, new Promise((r) => setTimeout(r, 4000))]).then(() => {
      if (over) return;
      html.classList.add('printing-deck');
      // two frames: the class has applied and late fits have run
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (over) return;
          // a browser whose print() returns at once, and that never says it finished, mustn't leave the page stuck
          giveUp = setTimeout(done, 60_000);
          window.print();
        }),
      );
    });
    return tidy;
  }, []);
  const inline = useMemo(() => ({ depth: 0, pageId: deck.pageId }), [deck.pageId]);
  return createPortal(
    <div className="deck-print deck" data-deck-theme={theme.id} data-deck-appearance={theme.appearance} style={theme.vars as React.CSSProperties | undefined} ref={ref} aria-hidden="true">
      {deck.slides.map((s, i) => (
        <div key={s.id}>
          <div className="print-page">
            <SlideView deck={deck} slide={s} index={i} width={WIDE.w} theme={theme.id} />
          </div>
          {notes && s.notes.length > 0 && (
            <div className="print-page print-notes">
              <div className="print-notes-head">
                Notes · slide {i + 1}
                {s.title ? ' · ' + s.title : ''}
              </div>
              <InlineContext.Provider value={inline}>
                {s.notes.map((n, j) => (
                  <p key={j} style={{ paddingLeft: `${n.depth * 1.2}em` }}>
                    <InlineText text={n.text} />
                  </p>
                ))}
              </InlineContext.Provider>
            </div>
          )}
        </div>
      ))}
    </div>,
    document.body,
  );
}
