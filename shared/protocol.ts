// WebSocket sync protocol between the app and a WorkspaceDO.
import type { EntityState } from './store';
import type { Member, Op } from './types';

export interface Peer {
  sid: string;
  userId: string;
  name: string;
  color: string;
  isAgent?: boolean;
  pageId?: string | null;
  blockId?: string | null;
  activity?: string | null;
  at: number;
}

/** why edits were turned away: the person can only read, or the edit isn't one the server can store */
export type Refusal = 'read_only' | 'invalid';

export type ClientMsg =
  /** `kinds`: this build keeps entities of kinds it doesn't know, so it can be sent any (shared/types.ts) */
  | { t: 'hello'; since: number; clientId: string; kinds?: boolean }
  | { t: 'push'; id: string; ops: Op[] }
  | { t: 'presence'; pageId?: string | null; blockId?: string | null }
  | { t: 'ping' };

export type ServerMsg =
  | { t: 'welcome'; you: Member; members: Member[]; seq: number; workspace: { id: string; name: string } }
  | { t: 'states'; states: EntityState[]; seq: number; done: boolean }
  /** the push is dealt with. `refused`: some or all of it was turned away for good, and why */
  | { t: 'ack'; id: string; seq: number; refused?: Refusal }
  /**
   * Nothing in the push was kept, because some of it is dated later than `limit` (ms): the device's clock is
   * ahead. It re-dates those writes from `now` (the server's time) and `after` (a timestamp later than
   * anything in the workspace) and sends them again. Not an `ack`: the edits stay in its outbox.
   */
  | { t: 'early'; id: string; limit: number; now: number; after: string }
  | { t: 'ops'; ops: Op[]; seq: number }
  | { t: 'presence'; peers: Peer[] }
  | { t: 'members'; members: Member[] }
  | { t: 'error'; message: string; fatal?: boolean }
  | { t: 'pong' };

export const PEER_COLORS = ['#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594', '#0090ff', '#8e4ec6', '#d6409f'];
export const colorFor = (id: string) => {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PEER_COLORS[h % PEER_COLORS.length];
};
