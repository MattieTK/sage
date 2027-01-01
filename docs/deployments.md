# Deployment profiles

For a new installation, follow [setup](setup.md). Use a distinct Worker, D1 database, OAuth namespace and content key for each site. Keep profiles and recovery material outside the repository. A site can use either GitHub registration or Cloudflare Access.

## Updating an installation

If the CLI created the site, use its [upgrade procedure](cli.md#resume-and-upgrade) with the existing operator directory. For a manual installation, select its existing profile with `SAGE_INSTANCE_FILE`. Compare `npm run instance:check` and `npm run deploy -- --dry-run` with your saved resource inventory before deploying. Keep the original storage identifiers, [content key](encryption.md), sign-in method and callback URLs. Changing a hostname also changes the browser origin, so check for unsynced edits and device-only workspaces before moving.

## Existing hosted sites

The original hosted installations use separate external profiles with a `compatibility` section to preserve existing data, sessions, token prefixes and callback origins. Omit this section on new sites. The guided installer cannot take over a hosted build.

Each hosted build needs the matching `SAGE_DEPLOYMENT` and an independently reviewed `SAGE_INSTANCE_SHA256` for its profile. If a check fails, compare the profile with the operator’s recovery inventory. Do not generate a replacement pin in the build. Hosted administrator email grants apply only to verified accounts on the selected installation. For your own site, set [administrator account IDs](setup.md#5-manage-this-instance).
