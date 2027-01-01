// How an attached file shows while it's on its way (src/client/uploads.ts): this device's copy with the
// upload's progress, Retry and Remove when it failed, and a calm "on its way" for members on other devices.
// Image and file lines, file and image properties and page banners all use these.
import { useEffect, useState, type CSSProperties } from 'react';
import type { Block } from '../../shared/types';
import { fileNameOf, formatBytes } from '../../shared/files';
import { attach, progressOf, removeUpload, retryUpload, useFile, type Upload } from '../client/uploads';
import { cx } from './util';

/** what an upload is doing, in words */
function label(u: Upload): string {
  if (u.status === 'failed') return u.error ?? 'Couldn’t upload it.';
  if (u.status === 'queued') return u.offline ? 'Waiting for the network' : 'Waiting to upload';
  if (u.retrying) return 'Connection lost. Trying again…';
  return `Uploading ${Math.round(progressOf(u) * 100)}% of ${formatBytes(u.size)}`;
}

/** keep presses on the controls from opening the line they sit in */
const hold = { onMouseDown: (e: React.MouseEvent) => e.stopPropagation(), onClick: (e: React.MouseEvent) => e.stopPropagation() };

/** the progress of an upload, and what can be done when it failed; `compact` for property values */
export function UploadStatus({ upload: u, compact, className }: { upload: Upload; compact?: boolean; className?: string }) {
  if (u.status === 'done') return null;
  const failed = u.status === 'failed';
  const pct = Math.round(progressOf(u) * 100);
  const text = label(u);
  return (
    <div className={cx('upload-state', failed && 'failed', u.status === 'queued' && 'waiting', compact && 'compact', className)} role="status" title={u.offline ? `${text}: it uploads when you’re back online` : text} {...hold}>
      {!failed && (
        <div className="upload-bar" role="progressbar" aria-label={`Uploading ${u.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <span style={{ width: pct + '%' }} />
        </div>
      )}
      {failed && <i className="ti ti-alert-triangle" aria-hidden />}
      {!compact && <span className="upload-label">{text}</span>}
      {failed && (
        <span className="upload-actions">
          <button className="btn small" onClick={() => retryUpload(u.id)} title={`Upload “${u.name}” again`} aria-label={`Upload “${u.name}” again`}>
            <i aria-hidden="true" className="ti ti-refresh" /> {!compact && 'Retry'}
          </button>
          <button className="btn small ghost" onClick={() => removeUpload(u.id)} title={`Remove “${u.name}”`} aria-label={`Remove “${u.name}”`}>
            <i aria-hidden="true" className="ti ti-x" /> {!compact && 'Remove'}
          </button>
        </span>
      )}
    </div>
  );
}

/** another member's device is still sending this file */
export function Elsewhere({ compact, style, className }: { compact?: boolean; style?: CSSProperties; className?: string }) {
  return (
    <span className={cx('upload-elsewhere', compact && 'compact', className)} style={style} title="Uploading from another device">
      <i className="ti ti-cloud-upload" aria-hidden />
      {!compact && <span>Uploading from another device</span>}
    </span>
  );
}

/** an image's reserved box: its natural size, scaled down to fit, so nothing moves when it loads */
function box(b: Block): { width?: number; height?: number; style?: CSSProperties } {
  return b.w && b.h ? { width: b.w, height: b.h, style: { aspectRatio: `${b.w} / ${b.h}` } } : {};
}

/** an image line: lazy, decoded off the main thread, in a box its size reserves */
export function ImageLine({ block: b }: { block: Block }) {
  const { src, upload, elsewhere } = useFile(b.url);
  const size = box(b);
  if (elsewhere) return <Elsewhere className="img-block" style={{ ...size.style, width: b.w ?? undefined }} />;
  return (
    <div className="upload-media">
      <img className="img-block" src={src} alt={b.text || fileNameOf(b.url)} draggable={false} loading="lazy" decoding="async" width={size.width} height={size.height} style={size.style} />
      {upload && <UploadStatus upload={upload} className="over" />}
    </div>
  );
}

/** a file line: a link to the file, with its upload's progress under it while it's on its way */
export function FileLine({ block: b }: { block: Block }) {
  const { src, upload, elsewhere } = useFile(b.url);
  const name = b.text || 'File';
  if (elsewhere)
    return (
      <span className="file-block pending">
        <i aria-hidden="true" className="ti ti-paperclip" /> {name}
        <Elsewhere compact />
      </span>
    );
  return (
    <div className="upload-file">
      <a className="file-block" href={src || undefined} target="_blank" rel="noreferrer" download={upload ? name : undefined} onMouseDown={(e) => e.stopPropagation()}>
        <i aria-hidden="true" className="ti ti-paperclip" /> {name}
      </a>
      {upload && <UploadStatus upload={upload} />}
    </div>
  );
}

/** an image property's value */
export function PropImage({ url, compact }: { url: string; compact?: boolean }) {
  const { src, upload, elsewhere } = useFile(url);
  if (elsewhere) return <Elsewhere compact />;
  return (
    <span className="upload-prop">
      <img src={src} alt={fileNameOf(url)} loading="lazy" decoding="async" style={{ maxHeight: compact ? 28 : 120, borderRadius: 4 }} />
      {upload && <UploadStatus upload={upload} compact />}
    </span>
  );
}

/** a file property's value */
export function PropFile({ url }: { url: string }) {
  const { src, upload, elsewhere } = useFile(url);
  const name = fileNameOf(url);
  return (
    <span className="upload-prop">
      <a className="ext-link" href={elsewhere ? undefined : src} target="_blank" rel="noreferrer" download={upload ? name : undefined} onClick={(e) => e.stopPropagation()}>
        <i aria-hidden="true" className="ti ti-paperclip" />
        {name}
      </a>
      {elsewhere && <Elsewhere compact />}
      {upload && <UploadStatus upload={upload} compact />}
    </span>
  );
}

/** a page's banner image */
export function Banner({ url }: { url: string }) {
  const gradient = url.startsWith('linear-gradient');
  const { src, upload, elsewhere } = useFile(gradient ? null : url);
  if (gradient) return <div className="banner" style={{ backgroundImage: url }} />;
  return (
    <div className={cx('banner', elsewhere && 'pending')} style={elsewhere ? undefined : { backgroundImage: `url("${src}")` }}>
      {elsewhere && <Elsewhere className="over" />}
      {upload && <UploadStatus upload={upload} className="over" />}
    </div>
  );
}

const hasFiles = (e: React.DragEvent | DragEvent) => !!e.dataTransfer?.types.includes('Files');

/**
 * Files dropped anywhere on a page that isn't a line (the title, the properties, an empty page, the room
 * below the outline) go at the end of it, or of the line it's zoomed into. Lines take their own drops, as
 * before or after themselves (Outliner.tsx).
 */
export function usePageDrop(pageId: string, parentId: string | null, readOnly: boolean) {
  const [over, setOver] = useState(false);
  if (readOnly) return { over: false, props: {} };
  const onLine = (e: React.DragEvent) => !!(e.target as HTMLElement).closest?.('.row[data-key]');
  return {
    over,
    props: {
      // a line under the pointer has the drop: the page doesn't show it's taking it as well
      onDragOverCapture: (e: React.DragEvent) => hasFiles(e) && onLine(e) && over && setOver(false),
      onDragOver: (e: React.DragEvent) => {
        if (!hasFiles(e) || e.defaultPrevented) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        if (!over) setOver(true);
      },
      onDragLeave: (e: React.DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false),
      onDrop: (e: React.DragEvent) => {
        setOver(false);
        if (!hasFiles(e) || e.defaultPrevented) return;
        e.preventDefault();
        attach(e.dataTransfer.files, { kind: 'lines', pageId, parentId });
      },
    },
  };
}

/**
 * A file dropped where nothing takes it would replace the app with the file (the browser opens it in the
 * tab). The window refuses such drops instead; a file input still takes its own.
 */
export function useFileDropGuard() {
  useEffect(() => {
    const open = (e: DragEvent) => !!(e.target as Element | null)?.closest?.('input[type=file]');
    const over = (e: DragEvent) => {
      if (!hasFiles(e) || e.defaultPrevented || open(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'none';
    };
    const drop = (e: DragEvent) => {
      if (hasFiles(e) && !e.defaultPrevented && !open(e)) e.preventDefault();
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);
}
