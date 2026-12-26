// A published definition is independent of the author's personal agent and the
// workspace replica. Installers approve their own tools, credentials and model.
export type ShareRole = 'view' | 'run' | 'edit';
export interface SharePolicy {
  general: ShareRole | null;
  grants: { user: string; role: ShareRole }[];
}
export interface ShareText {
  name: string;
  instructions: string;
}
export interface ShareLink {
  id: string;
  revision: string;
  approval: string;
}
export interface AgentShare extends ShareLink, ShareText {
  version: string;
  owner: string;
  general: ShareRole | null;
  teamApproval: string;
  role: ShareRole | 'owner';
  policy?: SharePolicy;
  proposals?: (ShareText & { id: string; author: string })[];
  transfer?: string;
}

export type ShareAction =
  | ({ action: 'create'; policy: SharePolicy } & ShareText)
  | ({ id: string; version: string } & (
    | { action: 'access'; policy: SharePolicy }
    | ({ action: 'publish' | 'propose' } & ShareText)
    | { action: 'approve' | 'reject'; proposal: string }
    | { action: 'transfer'; user: string | null }
    | { action: 'accept' | 'decline' | 'retire' }
  ));

export type ShareSummary = Omit<AgentShare, 'instructions' | 'policy' | 'proposals'>;
