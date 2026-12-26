// The browser side of accounts (Better Auth, served by the Worker at /api/auth on this origin).
// Loaded on demand: only signing in and out need it.
import { createAuthClient } from 'better-auth/client';

export const authClient = createAuthClient();
