import { useRef, useState, type ReactElement } from 'react';
import { pairedHeadings } from '../../../shared/structure';
import type { Block } from '../../../shared/types';
import { app } from '../../client/app';
import type { Row } from './commands';

// The editor, selection and keyboard navigation all keep the same flat row list.
// Only the rendered branches move into a grid, in their existing reading order.
export function layoutColumns(rows: Row[], rendered: ReactElement[], readOnly: boolean) {
  let start = 0;
  const output: ReactElement[] = [];
  const nextRoot = (i: number) => {
    i++;
    while (i < rows.length && rows[i].depth > 0) i++;
    return i;
  };
  for (let i = 0; i < rows.length; i++) {
    const first = rows[i].block;
    if (rows[i].depth || !first.columns) continue;
    const middle = nextRoot(i);
    if (!pairedHeadings(first, rows[middle]?.block)) continue;
    const end = nextRoot(middle);
    for (let j = start; j < i; j++) output.push(rendered[j]);
    output.push(
      <Columns key={first.id} first={first} readOnly={readOnly}
        left={rendered.slice(i, middle)} right={rendered.slice(middle, end)} />,
    );
    start = end;
    i = end - 1;
  }
  return start ? output.concat(rendered.slice(start)) : rendered;
}

const MIN = 35, MAX = 65;
const clamp = (width: number) => Math.round(Math.max(MIN, Math.min(MAX, width)));

function Columns({ first, left, right, readOnly }: {
  first: Block; left: ReactElement[]; right: ReactElement[]; readOnly: boolean;
}) {
  const saved = clamp(first.columns?.width ?? 50);
  const [preview, setPreview] = useState<number | null>(null);
  const width = preview ?? saved;
  const drag = useRef<{ x: number; start: number; available: number; pointer: number } | null>(null);

  const save = (value: number) => {
    const current = app.store.block(first.id)?.columns;
    if (readOnly || !current || current.group !== first.columns?.group || clamp(value) === saved) return;
    app.ws.updateBlock(first.id, { columns: { ...current, width: clamp(value) } }, 'resize:' + first.id);
  };
  const cancel = () => {
    drag.current = null;
    setPreview(null);
  };

  return (
    <div className="outline-pair">
      <div className="outline-columns" style={{ gridTemplateColumns: `minmax(0, ${width}fr) 80px minmax(0, ${100 - width}fr)` }}>
        <div className="outline-column">{left}</div>
        {readOnly ? <div className="column-space" /> : (
          <div className="column-divider" role="separator" aria-orientation="vertical" aria-label="Resize columns"
            aria-valuemin={MIN} aria-valuemax={MAX} aria-valuenow={width} aria-valuetext={width + '% left, ' + (100 - width) + '% right'}
            title="Drag to resize · Double-click to balance" tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Escape') cancel();
              else if (e.key === 'ArrowLeft') save(width - 5);
              else if (e.key === 'ArrowRight') save(width + 5);
              else if (e.key === 'Home') save(MIN);
              else if (e.key === 'End') save(MAX);
              else if (e.key === 'Enter') save(50);
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
            onDoubleClick={() => save(50)}
            onPointerDown={(e) => {
              if (e.button !== 0 || !e.isPrimary) return;
              const divider = e.currentTarget;
              const available = divider.previousElementSibling!.getBoundingClientRect().width + divider.nextElementSibling!.getBoundingClientRect().width;
              if (!available) return;
              divider.setPointerCapture(e.pointerId);
              drag.current = { x: e.clientX, start: width, available, pointer: e.pointerId };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (d?.pointer === e.pointerId) setPreview(clamp(d.start + (e.clientX - d.x) * 100 / d.available));
            }}
            onPointerUp={(e) => {
              const d = drag.current;
              if (d?.pointer !== e.pointerId) return;
              save(d.start + (e.clientX - d.x) * 100 / d.available);
              cancel();
            }}
            onLostPointerCapture={cancel}
            onPointerCancel={cancel}>
            <span aria-hidden="true"><i className="ti ti-grip-vertical" /></span>
          </div>
        )}
        <div className="outline-column">{right}</div>
      </div>
    </div>
  );
}
