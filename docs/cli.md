# Sage CLI

The CLI runs from its npm package or a checkout. A workspace connection and a Cloudflare installation are independent. You can connect to a hosted or self-hosted workspace without a Cloudflare account.

## Install the CLI

Use npm with Node.js 22.19+ on the 22.x line or 24+. We recommend Node.js 24.

```sh
npm install --global @mattietk/sage@preview
sage connect                        # use a workspace you already have
sage setup                          # or install Sage on your Cloudflare account
```

To run one command without installing anything, use `npx @mattietk/sage@preview setup`. The package names one commit of the [public repository](https://github.com/MattieTK/sage) and a digest of its application files. Setup and upgrades download that commit into a temporary directory and stop if anything differs. You don't need Git.

### Install from source

To deploy your own changes to Sage, build the CLI from your checkout instead. It carries that checkout's source and never downloads another. Both provide the same `sage` command, so a global install replaces the other one.

```sh
git clone https://github.com/MattieTK/sage.git
cd sage
npm run cli:install
sage setup --plan
sage setup
```

`npm run cli:install` bundles this copy of Sage and installs its `sage` command in your global npm prefix. You can skip `npm ci` in the checkout. Raise `version` in `cli/package.json` when you change the source, since an installation refuses different contents under the same version. `sage setup --plan` previews the private defaults offline. `sage setup` starts [guided setup](#install-on-cloudflare), which installs the locked dependencies in a temporary directory and asks before creating resources and again before deployment. To avoid a global install, use the local package below.

## Try the package locally

Run these commands from the repository root to install into an isolated directory and leave your global commands unchanged.

```sh
npm run cli:pack
unset SAGE_RELEASE_FILE
npm install --prefix ./dist/pilot ./dist/cli/mattietk-sage-0.1.6.tgz
./dist/pilot/node_modules/.bin/sage help
./dist/pilot/node_modules/.bin/sage setup --plan
```

Below, use that binary in place of `sage`. The tarball includes the application source and a local guide (`sage guide`). Setup verifies the source before extraction. Set `SAGE_RELEASE_FILE` to a `sage-source` archive from `npm run cli:pack` to install without GitHub. It must hold the same source as the CLI. To run client commands directly from a checkout use `node cli/sage.mjs`. Run `npm install --prefix cli` first for credential storage. Keep optional dependencies enabled.

## Connect

```sh
sage connect                              # hosted Sage
sage connect https://notes.example.org --as work
sage profiles
sage use work
sage status
```

The browser opens on the same origin. Check the email, terminal code, workspace and permission before approving. The code expires in five minutes. Read access includes the entire workspace and export. Write access also allows editing and deleting content. The browser keeps the signed-in session. The terminal gets one revocable workspace token. The effective permission cannot exceed your current role.

- Use `--no-browser` to open the printed address on a different machine. Alternatively, visit `/cli` on your instance and enter the code. Never approve a code sent to you by someone else.
- To use an existing token, run `sage connect https://notes.example.org --token-prompt --as work`. Create a token in **Settings → Agents & API**. This also works with instances that predate browser approval.
- Add `--no-save` without an alias to verify access once. A newly paired token is revoked after verification. A supplied token stays valid.
- `~/.sage/profiles.json` holds profile metadata. Secrets go in the OS credential store. If the keyring is unavailable, unlock it or use one-shot credentials. No fallback writes your token to disk in plaintext.
- `sage revoke work` invalidates the credential on the server and removes it locally. On older servers or lost devices revoke in **Settings → Agents & API**. `sage forget work` only removes it locally. Revoking a shared token affects every copy.
- Use HTTPS with a hostname and optional port. Local development also accepts HTTP on localhost or loopback. For a local test, follow [local setup](setup.md#run-it-locally) and run `sage connect http://localhost:5173 --no-save`.

## Work with a workspace

```sh
sage --profile work capture "Ask Maya about launch"
sage --profile work search launch --within "@modified_at=thisweek" --json
sage --profile work page "Project notes"
echo "- [ ] Call the venue" | sage --profile work journal add
sage --profile work tools --json
sage --profile work call search '{"query":"@todo @overdue"}'
sage --profile work listen AGENT_ID
```

Scoped search checks titles, properties and lines in one tool call. Use `--offset` with the response’s `nextOffset` to continue. See [query examples](agent-tools.md#try-the-recent-content-search). A listener runs while its process is open. It checkpoints successful events and can pass JSON on stdin to a local program after `--`. See [event delivery](mcp.md#event-agents).

For automation supply `--profile NAME` or set both `SAGE_URL` and `SAGE_TOKEN` from your secret manager. Explicit profiles ignore environment credentials. With several saved profiles an unattended write needs an explicit target. For one-shot use set `SAGE_URL`, leave `SAGE_TOKEN` unset and pipe a token to `sage status --token-stdin`. Supply command content as arguments when stdin carries the credential. Keep account tokens out of shell history and logs.

Use `--json` for structured results. Listener events are JSON lines. Errors go to stderr. Exit codes are 0 for success, 1 for an operational failure, 2 for CLI usage, 3 for authorization, 4 for connection or server failures and 5 for profile storage.

### Edit Markdown locally

```sh
sage --profile work mirror ./notes
sage --profile work push "./notes/Notes/Launch.md"
```

Use a new or empty directory. The hidden `.sage-mirror.json` binds the snapshot to its origin, account, workspace and collection folders. Preserve this file, page identifiers, revisions and block IDs. Add new Markdown files inside an existing collection folder. The CLI refuses linked paths and mismatched targets. It skips unchanged pages, and never deletes remote pages just because a local file is missing. A push can save earlier files before a later conflict. Review the server copy and merge edits in a fresh mirror after a conflict or interrupted save. Earlier unbound mirrors must be merged into a fresh copy.

Mirrors and exports contain plaintext content. Protect the directory and keep it out of source control. `sage export` exports workspace states and excludes attachments. It is insufficient for recovery of an installation.

## Install on Cloudflare

For a private site, use a Cloudflare account with an active domain. Sign in with an account that can manage Workers, DNS, Zero Trust, D1, KV and Secrets Store. Sage installs the release’s locked `cf` version in a temporary directory. It uses the Cloudflare login on this machine and can launch `cf auth login` if needed. Workspace tokens play no part in deployment.

```sh
sage setup --plan                   # offline preview, no writes
sage setup                          # guided installation
```

Use a separate `--dir` per installation. The default is `~/.sage/instances/default`. Keep that directory for diagnostics and upgrades. To choose the target in advance, run

```sh
sage setup --dir ~/.sage/instances/notes --host notes.example.org --owner you@example.org
```

1. **Choose the site.** Select an account and sign-in mode. Private is the default. Sage suggests a free Worker name and a hostname in an active zone. With `--host`, Workers AI defaults off unless you supply `--workers-ai`. Check the proposed owner email before confirming. It controls who can sign in through Access. It does not grant Sage instance administration.
2. **Check the plan.** Sage lists the exact account, hostname, resources, login policy, backup destination and potential charges. An offline plan cannot check availability. Interactive setup stops on conflicting Workers, DNS targets, Access applications, databases, namespaces or secret names. See [new Cloudflare accounts](#new-cloudflare-accounts) if yours has no Cloudflare One team or Secrets Store.
3. **Confirm provisioning.** For private setup Sage creates a content key and a separate Better Auth secret, reads back their recovery backup, then adds the content key to Secrets Store with Workers scope. It creates an owner-only Access application and a second application on `/api/v1` where Sage handles token authentication and CLI pairing. It provisions D1 and KV. No existing Access rules are edited.
4. **Review the dry run.** Check the selected Worker, hostname and bindings. The second confirmation applies migrations and deploys. Sage checks the active Worker version, signed-out access and API token enforcement. Complete sign-in yourself to verify your identity provider. You can then connect a workspace.
5. **Keep a separate secure backup.** Save the recovery entry and the private `installer.json` and `sage.instance.json` files outside this machine. Never rotate a content key to fix a failed installation. To manage the instance, add your Sage account ID to `admins` in `sage.instance.json` and run `sage upgrade` with the same directory. See [instance administration](setup.md#5-manage-this-instance).

### New Cloudflare accounts

Private sign-in needs a Cloudflare One team, and the content key needs a Secrets Store. An account has one of each. Setup handles both if they're missing.

- **Cloudflare One team.** Setup asks for a team name or lets Cloudflare generate one, lists the team in the plan and creates it after you confirm. A new team [signs people in with their Cloudflare login](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/cloudflare/), limited to members of the account, so use a member's email address as the owner. If Cloudflare refuses, choose a team name and plan in the [Cloudflare One dashboard](https://one.dash.cloudflare.com/) and resume.
- **Secrets Store.** Cloudflare creates the store when an administrator [first opens its page](https://developers.cloudflare.com/secrets-store/integrations/workers/). Setup opens that page and continues by itself when the store appears. `cf` has no command to create a store yet. If you set `CLOUDFLARE_API_TOKEN` with permission to edit Secrets Store, setup creates it through the API after you confirm the plan, and you don't need the dashboard.

### Recovery storage and manual options

- The default is your OS credential store, under **Sage installation recovery** with the hostname and installation ID printed during setup. If unavailable, unlock the store or explicitly supply `--recovery-file /absolute/path/notes-recovery.json` on POSIX systems. This is a **plaintext** backup, created with mode 600 in an existing directory you own outside any Git repository. Other users must have no write permission on the directory. Sage never silently falls back to a file. After verification the same backup must remain available for interrupted setup.
- To keep manually configured Access, supply `--aud AUDIENCE` and optionally `--team-domain TEAM.cloudflareaccess.com` instead of `--owner`. Verify your rules, including the API exception, using [sign-in setup](setup.md#1-pick-a-name-hostname-and-sign-in-mode). This mode also supports a private group. Sage checks the application and sign-in challenge but leaves the policy to you.
- For an existing [backed-up content key](setup.md#2-back-up-a-content-key), supply `--store-id`, `--secret-name` and `--fingerprint` with the decoded key’s SHA-256. Supply a [Worker secrets file](setup.md#4-first-deployment) with `--secrets-file` and back it up separately. You may also supply your own Worker secrets while allowing Sage to generate the content key.
- Use `--public` only for open GitHub registration. Supply a Worker secrets file containing `BETTER_AUTH_SECRET`, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` for your GitHub OAuth app. Use the exact callback displayed during setup. A public workers.dev hostname requires an explicit `CLOUDFLARE_API_TOKEN` for account subdomain verification.

### Resume and upgrade

Repeat `sage setup` with the same `--dir` to resume interrupted creation. Sage checks unique creation markers before resuming an interrupted Access or content secret request. For D1 and KV, verify the exact resource ID in Cloudflare before confirming recovery. A stale lock can be removed only after verifying that no installer is running. Keep any resources already created.

After an interrupted upload, check Cloudflare’s deployment history. Repeat the original command (`sage setup` or `sage upgrade`) with the same directory, CLI release and unchanged profile. Sage can record a completed upload without deploying again when the active version serves all traffic and matches the saved upload tag. If the deployment changed independently, stop and reconcile it with your installation records.

For an update, install a newer CLI (`npm install --global @mattietk/sage@preview`) and use the original operator directory. The installer rejects downgrades and different source carrying the same version. To resume with an earlier release, install its exact version, such as `@mattietk/sage@0.1.6-preview.1`. If you built the CLI from a checkout, keep its tarball. Leave the saved version and digest intact.

```sh
sage doctor
sage upgrade --plan
sage upgrade
```

Doctor and the upgrade plan need Cloudflare read access, GitHub for the pinned source, and npm or a populated npm cache for the locked dependencies. They report the selected installation and pending migrations. Doctor also checks the live site without signing in. If live checks fail after deployment, fix the issue or allow time for DNS propagation and rerun `sage doctor`. The deployment is already recorded. The installer checks for changed accounts, Workers, deployments, resource IDs, storage settings and previously applied migration files. A CLI update alone never deploys. Use one deployment owner for each site. Existing [hosted installations](deployments.md) stay on Workers Builds and cannot be adopted by this wizard.

## Check the local installer

Run `npm run cli:pack` and `node scripts/verify-cli.mjs` to check the package offline. A package built this way contains your checkout and is marked private so it can't be published to npm by accident. Keep the exact archive you used for each install or upgrade.
