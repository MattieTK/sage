// Talking to the Worker from the UI: whether we're online, and errors the UI can act on. Every failure
// becomes an ApiError with a code — `offline`, `signin` (signed out: the session ended) or what the
// server said — so screens can explain and offer the right recovery instead of showing a status line.
import { useSyncExternalStore } from 'react';

const subscribe = (fn: () => void) => {
  window.addEventListener('online', fn);
  window.addEventListener('offline', fn);
  return () => {
    window.removeEventListener('online', fn);
    window.removeEventListener('offline', fn);
  };
};

export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status = 0,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const isOffline = (e: unknown) => e instanceof ApiError && e.code === 'offline';

/** JSON request to the Worker; throws ApiError */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  if (!navigator.onLine) throw new ApiError('You’re offline.', 'offline');
  let r: Response;
  try {
    r = await fetch(path, { ...init, redirect: 'manual', headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  } catch {
    // fetch only rejects when the request never got an answer
    throw new ApiError(navigator.onLine ? 'Couldn’t reach Sage’s server.' : 'You’re offline.', navigator.onLine ? 'unreachable' : 'offline');
  }
  if (r.type === 'opaqueredirect' || r.status === 401) throw new ApiError('You’ve been signed out.', 'signin', 401);
  const d = (await r.json().catch(() => null)) as (T & { error?: string; code?: string; detail?: string }) | null;
  if (!r.ok) throw new ApiError(d?.error ?? `The server answered ${r.status}.`, d?.code ?? 'http_' + r.status, r.status, d?.detail);
  return d as T;
}

// Bind private responses to the account that opened the view. Cookies can
// switch to a different workspace member in another tab.
export function personalApi(user: string) {
  return <T>(path: string, init?: RequestInit) => api<T>(path, {
    ...init, headers: { ...init?.headers, 'X-Sage-User': user },
  });
}
