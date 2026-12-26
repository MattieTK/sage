// Better Auth options that shape the accounts database. `npm run auth:migration` generates D1
// migrations from these, so anything that adds tables or columns (plugins, extra user fields) goes here.
// Kept free of runtime imports so the migration script can load it under plain Node.
import type { BetterAuthOptions } from 'better-auth';

export const authSchemaOptions = {
  // a login joins an account when the person signed in to it adds it, never because its email matches: an address can change hands.
  // (Who a first sign-in belongs to in Sage itself, including people known from Access, is up to `resolve` in directory.ts.)
  account: { accountLinking: { enabled: true, disableImplicitLinking: true } },
} satisfies Partial<BetterAuthOptions>;
