import { applyCapture, asCaptureTask, type CaptureTarget } from '../../shared/capture';
import type { Workspace } from '../../shared/workspace';
import { Observable } from './observable';

export interface CaptureRequest {
  text?: string;
  title?: string;
  url?: string;
  pickTarget?: boolean;
  target?: CaptureTarget;
}

export interface CaptureDraft {
  text: string;
  target: CaptureTarget;
  timestamp: boolean;
  task: boolean;
}

export interface CaptureSession {
  id: number;
  workspaceId: string;
  userId: string;
  draft: CaptureDraft;
  resumed: boolean;
  hasOthers: boolean;
  picking: boolean;
}

const owner = (workspaceId: string, userId: string) => JSON.stringify([workspaceId, userId]);

// Private to this running tab. Never put unfinished notes in settings, storage or the sync outbox.
export class CaptureDrafts {
  readonly active = new Observable<CaptureSession | null>(null);
  private sequence = 0;
  private pending = new Map<string, CaptureDraft[]>();

  open(workspaceId: string, userId: string, fallback: CaptureTarget, req: CaptureRequest = {}) {
    // A share can arrive while the previous note is still on screen.
    this.close();
    const key = owner(workspaceId, userId);
    const drafts = this.pending.get(key) ?? [];
    const parts: string[] = [];
    for (const value of [req.title, req.text, req.url]) {
      const part = value?.trim();
      if (part && !parts.some((p) => p.includes(part))) parts.push(part);
    }
    const previous = !parts.length && !req.target ? drafts.shift() : undefined;
    if (!drafts.length) this.pending.delete(key);
    const session: CaptureSession = {
      id: ++this.sequence, workspaceId, userId,
      draft: previous ?? { text: parts.join('\n'), target: req.target ?? fallback, timestamp: true, task: false },
      resumed: !!previous, hasOthers: drafts.length > 0, picking: !!req.pickTarget,
    };
    this.active.set(session);
    return session;
  }

  edit(patch: Partial<CaptureDraft>) {
    const current = this.active.get();
    if (current) this.active.update({ draft: { ...current.draft, ...patch } });
  }

  escape() {
    if (this.active.get()?.picking) this.active.update({ picking: false });
    else this.close();
  }

  close(action: 'keep' | 'next' | 'discard' = 'keep') {
    const current = this.active.get();
    if (!current) return;
    if (action !== 'discard' && current.draft.text.trim()) {
      const key = owner(current.workspaceId, current.userId);
      const drafts = this.pending.get(key) ?? [];
      if (action === 'next') drafts.push(current.draft);
      else drafts.unshift(current.draft);
      this.pending.set(key, drafts);
    }
    this.active.set(null);
  }

  submit(ws: Workspace) {
    const current = this.active.get();
    if (!current?.draft.text.trim()) throw new Error('Nothing to capture.');
    const { target, text, task, timestamp } = current.draft;
    const clean = text.trim();
    const result = applyCapture(ws, {
      text: task && target !== 'new_page' ? asCaptureTask(clean) : clean,
      target,
      timestamp: target !== 'new_page' && timestamp,
    });
    this.close('discard');
    return result;
  }
}
