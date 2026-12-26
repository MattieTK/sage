import type { ShareLink, ShareText } from './agent-sharing';

export interface TeamSettings {
  schedule: string;
  timezone: string;
  enabled: boolean;
  allowRunners: boolean;
  model: string;
}
export type TeamChange = { version: string | null } & (
  | { action: 'install'; publication: ShareLink; settings: TeamSettings }
  | { action: 'stop' | 'remove' | 'run' }
);
export interface TeamView {
  manager: boolean;
  canRun: boolean;
  installation: (TeamSettings & ShareText & { version: string; revision: string }) | null;
  busy?: boolean;
  nextRunAt?: number | null;
  results?: { id: string; at: number; text: string }[];
}
