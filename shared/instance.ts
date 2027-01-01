import { MAX_FILE_BYTES } from './files';

export const MB = 1024 * 1024;
export const limitFields = {
  workspaces: { label: 'Workspaces per account', min: 1, max: 1000, privateUnlimited: true },
  storageMB: { label: 'File storage per owner (MB)', min: 0, max: 1_000_000, privateUnlimited: false },
  uploadMB: { label: 'Single upload (MB)', min: 1, max: MAX_FILE_BYTES / MB, privateUnlimited: false },
  chat: { label: 'Daily chat requests per person', min: 0, max: 1_000_000, privateUnlimited: true },
  agents: { label: 'Daily agent requests per workspace', min: 0, max: 1_000_000, privateUnlimited: true },
};
export type Limit = keyof typeof limitFields;
export type Limits = { workspaces: number | null; storageMB: number; uploadMB: number; chat: number | null; agents: number | null };
export type InstancePolicy = { revision: number; limits: Limits };
export type Providers = { workers: boolean; openai: boolean; anthropic: boolean };
export interface InstanceStatus extends InstancePolicy {
  mode: 'public' | 'private' | 'development';
  providers: Providers;
  githubApp: boolean;
  analytics: boolean;
  overrides: boolean;
  storage: 'SQLite' | 'R2';
}

export function defaults(isPrivate: boolean): Limits {
  return { workspaces: isPrivate ? null : 3, storageMB: 100, uploadMB: MAX_FILE_BYTES / MB, chat: isPrivate ? null : 10, agents: isPrivate ? null : 10 };
}

export function validLimits(input: unknown, isPrivate: boolean): input is Limits {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== Object.keys(limitFields).length) return false;
  return Object.entries(limitFields).every(([key, spec]) => {
    const value = (input as Record<string, unknown>)[key];
    if (isPrivate && spec.privateUnlimited && value === null) return true;
    return typeof value === 'number' && Number.isInteger(value) && value >= spec.min && value <= spec.max;
  });
}
