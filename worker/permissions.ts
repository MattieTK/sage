// Only recognised roles confer access. Wire values and old rows can fall outside the TypeScript union.
export function canWrite(role: unknown) {
  return role === 'owner' || role === 'admin' || role === 'member';
}

export function effectiveScope(role: unknown, grant: unknown, tokenScopes?: readonly string[]) {
  return canWrite(role) && grant === 'write' && (!tokenScopes || tokenScopes.includes('write')) ? 'write' : 'read';
}
