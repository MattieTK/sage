import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { collections, resolveScene, searchScenes, suggestedScenes, type SceneId } from '../../../shared/illustrations';
import { app } from '../../client/app';
import { isTouch, useMedia } from '../../client/media';
import { useObservable } from '../../client/observable';
import { Popover } from '../Menu';
import { keyboardOverlayOpen } from '../util';
import { imageFor, paperGradient } from './art';

export type Choice = 'auto' | SceneId;
type Pick = (choice: Choice | null) => void;

export function useDarkArt() {
  const theme = useObservable(app.ui, (u) => u.theme);
  const osDark = useMedia('(prefers-color-scheme: dark)');
  return theme === 'dark' || theme === 'phosphor' || (theme === 'auto' && osDark);
}

export function useBand(value: string | null, title: string) {
  const dark = useDarkArt();
  return useMemo(() => {
    if (!value) return {};
    const { id } = resolveScene(value, title);
    return { 'data-scene': id, style: { backgroundImage: paperGradient(id, dark) } };
  }, [value, title, dark]);
}

export function SceneArt({ id, dark }: { id: SceneId; dark: boolean }) {
  const { src, zenith } = imageFor(id, dark);
  return (
    <span className="section-art" aria-hidden="true" style={{ backgroundColor: zenith }}>
      <img alt="" src={src} draggable={false} />
    </span>
  );
}

export function ScenePicker({
  anchor,
  value,
  title,
  onPick,
  close,
}: {
  anchor: HTMLButtonElement;
  value: string | null;
  title: string;
  onPick: Pick;
  close: () => void;
}) {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const dark = useDarkArt();
  const [night, setNight] = useState(dark);
  const results = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const rect = anchor.getBoundingClientRect();
  const suggested = resolveScene('auto', title);
  const list = useMemo(() => {
    const found = searchScenes(query).filter((s) => !group || s.group === group);
    if (query.trim() || group) return found;
    const related = suggestedScenes(title);
    const first = value && value !== 'auto' ? [resolveScene(value, title), ...related] : related;
    return [...new Set([...first, ...found])];
  }, [query, group, title, value]);
  const resetScroll = () => {
    if (results.current) results.current.scrollTop = 0;
  };
  const pick = (v: Choice | null) => {
    close();
    anchor.focus({ preventScroll: true });
    onPick(v);
  };
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      // the palette or a dialog opened over the picker: Escape is theirs (and focus stays with them)
      if (e.key !== 'Escape' || e.isComposing || keyboardOverlayOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      close();
      anchor.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close, anchor]);
  function keys(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      anchor.focus({ preventScroll: true });
      return;
    }
    const grid = results.current;
    if (!grid || !list.length || e.nativeEvent.isComposing) return;
    const buttons = Array.from(grid.querySelectorAll('button'));
    if (e.target === search.current) {
      if (e.key === 'Enter') {
        e.preventDefault();
        pick(list[0].id);
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        buttons[0].focus();
      }
      return;
    }
    const i = buttons.indexOf(e.target as HTMLButtonElement);
    if (i < 0) return;
    const cols = buttons.filter((b) => b.offsetTop === buttons[0].offsetTop).length;
    const delta = { ArrowUp: -cols, ArrowDown: cols, ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!delta) return;
    e.preventDefault();
    if (i + delta < 0) search.current?.focus();
    else buttons[Math.min(i + delta, buttons.length - 1)].focus();
  }
  return (
    <Popover x={rect.right - 480} y={rect.bottom + 6} anchorBottom={rect.top} width={480} className="scene-pop" stableTop onClose={close}>
      <div className="scene-picker" role="dialog" aria-label="Choose illustration" onKeyDown={keys} onContextMenu={(e) => e.stopPropagation()}>
        <div className="scene-search">
          <i aria-hidden="true" className="ti ti-search" />
          <input
            ref={search}
            type="search"
            autoFocus={!isTouch()}
            placeholder="Search by name, topic or season…"
            aria-label="Search illustrations"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              resetScroll();
            }}
          />
          <button
            className="icon-btn"
            aria-label="Close illustrations"
            onClick={() => {
              close();
              anchor.focus();
            }}
          >
            <i aria-hidden="true" className="ti ti-x" />
          </button>
        </div>
        <div className="scene-tools">
          <select
            aria-label="Illustration collection"
            value={group}
            onChange={(e) => {
              setGroup(e.target.value);
              resetScroll();
            }}
          >
            <option value="">All scenes</option>
            {Object.keys(collections).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
          <span aria-live="polite">
            {list.length} {list.length === 1 ? 'scene' : 'scenes'}
          </span>
          <div className="scene-modes" role="group" aria-label="Preview lighting">
            {(['Light', 'Dark'] as const).map((mode, i) => (
              <button
                key={mode}
                className="bare-btn"
                aria-pressed={!!i === night}
                title={mode + ' preview'}
                aria-label={mode + ' preview'}
                onClick={() => setNight(!!i)}
              >
                <i aria-hidden="true" className={i ? 'ti ti-moon' : 'ti ti-sun'} />
              </button>
            ))}
          </div>
        </div>
        <div className="scene-results" ref={results}>
          {list.map((s, i) => (
            <button
              key={s.id}
              tabIndex={i === 0 ? 0 : -1}
              className="bare-btn scene-tile"
              aria-pressed={value === s.id}
              onClick={() => pick(s.id)}
            >
              <span>
                <SceneArt id={s.id} dark={night} />
                {value === s.id && <i className="ti ti-check" aria-hidden="true" />}
              </span>
              {s.name}
            </button>
          ))}
          {!list.length && (
            <div className="scene-empty">
              No matching scenes
              <button
                className="btn small"
                onClick={() => {
                  setQuery('');
                  setGroup('');
                  search.current?.focus();
                }}
              >
                Clear filters
              </button>
            </div>
          )}
        </div>
        <div className="scene-actions">
          <button className="bare-btn" aria-pressed={value === 'auto'} onClick={() => pick('auto')} title="Follow changes to this title">
            <span>
              <SceneArt id={suggested.id} dark={night} />
            </span>
            <span>
              Match title<small>{suggested.name}</small>
            </span>
            {value === 'auto' && <i className="ti ti-check" aria-hidden="true" />}
          </button>
          {value && (
            <button className="bare-btn" aria-label="Remove illustration" onClick={() => pick(null)}>
              <i className="ti ti-photo-off" aria-hidden="true" />
              Remove
            </button>
          )}
        </div>
      </div>
    </Popover>
  );
}

// Both the page banner and the outline use the same artwork, preview and
// choice. A manual choice stays fixed even if the text changes later.
export function Illustration({ value, title, onPick }: { value: string; title: string; onPick?: Pick }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const dark = useDarkArt();
  const scene = resolveScene(value, title);
  const art = <SceneArt id={scene.id} dark={dark} />;
  if (!onPick) return <span className="section-picture">{art}</span>;
  return (
    <>
      <button
        className="bare-btn section-picture"
        aria-label="Change illustration"
        aria-description={scene.name}
        title={scene.name + ' · Change illustration'}
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        onMouseDown={(e) => {
          if (anchor) {
            e.stopPropagation();
            e.nativeEvent.stopPropagation();
          }
        }}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        {art}
        <i aria-hidden="true" className="ti ti-photo-edit" />
      </button>
      {anchor && <ScenePicker anchor={anchor} value={value} title={title} onPick={onPick} close={() => setAnchor(null)} />}
    </>
  );
}
