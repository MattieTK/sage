// Used by the Worker; config/instance.ts has the build's copy. Keep the literal address out of deployment
// summaries. This is an identifier, not a secret or a substitute for authentication.
import { createHash } from 'node:crypto';

export function adminEmailHash(email: string) {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}
