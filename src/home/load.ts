import type { Session } from '../client/app';

/**
 * Someone with nothing on this device, opening `/` on the public site, is shown the homepage once `/api/me` says
 * no one is signed in, so its code is worth fetching alongside that question rather than after it. Nothing renders
 * any sooner: a cookie that outlived this device's session still opens the app.
 */
export function homeLikely(session: Pick<Session, 'user' | 'workspaces'>, path: string): boolean {
  return __SAGE_HOME__ && path === '/' && !session.user && !session.workspaces.length;
}
