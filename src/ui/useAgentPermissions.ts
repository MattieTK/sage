import { useQuery } from '@tanstack/react-query';
import type { GrantSettings } from '../../shared/connections';
import { app } from '../client/app';
import { personalApi } from '../client/network';

export function useAgentPermissions(target: string) {
  const api = personalApi(app.me.id);
  const queryKey = ['connection-grants', app.me.id, app.workspaceId, target];
  const url = `/api/workspaces/${app.workspaceId}/connection-grants?target=${encodeURIComponent(target)}`;
  return useQuery({ queryKey, queryFn: () => api<GrantSettings>(url), enabled: app.me.role !== 'reader' && !app.isLocal(),
    gcTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false });
}
