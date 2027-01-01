# Setting up Sage

[Use the hosted Sage](https://sage.tk.gg) with a GitHub account, try it locally, or run the same code on your own Cloudflare account. Your own installation has its own accounts, workspaces, files and agent histories. Signing in on one server does not transfer data to another.

## What you need

- Node.js 24 (recommended), npm and a clean clone or source archive of this repository. The Cloudflare tools support Node.js 22.19+ on the 22.x line or 24+. Run `npm ci` in the repository for local development or manual deployment. [Guided setup](#deploy-your-own) installs its own dependencies.
- A Cloudflare account for deployment or live Workers AI. For local testing with AI off, skip Cloudflare sign-in.
- The `cf` CLI comes with the project's dependencies. For manual deployment sign in once with `npx cf auth login`. Guided setup can open the login prompt for you.

## Run it locally

You don't need to change any config for this.

```sh
npm run db:migrate:local                 # account tables in the local D1 (.cloudflare/state)
SAGE_DEV_ACCESS=on SAGE_DEV_AI=off npm run dev          # http://localhost:5173
```

`SAGE_DEV_ACCESS=on` signs every request in as a sample person, so you don't need a login provider. To change the sample person, set `SAGE_DEV_EMAIL`, `SAGE_DEV_NAME` and `SAGE_DEV_GROUPS`. The dev server warns about missing secrets. You can ignore the warning in this mode.

The development server listens on all interfaces. Only use sample sign-in on a trusted network with synthetic data. Omit `SAGE_DEV_AI=off` after `npx cf auth login` to use real Workers AI. To test administration, find the sample Sage account ID under **Settings → Account** and restart with `SAGE_INSTANCE_ADMINS=<id>` alongside the development flags.

To try the real sign-in flow, run `npm run dev` without `SAGE_DEV_ACCESS`. Create a `.dev.vars` file (it's gitignored) with these values:

```sh
BETTER_AUTH_SECRET=...      # any long random string: openssl rand -base64 32
GITHUB_CLIENT_ID=...        # a GitHub OAuth app for development
GITHUB_CLIENT_SECRET=...    # callback: http://localhost:5173/api/auth/callback/github
```

Run `npm test` and `npm run typecheck` before sending changes.

## Deploy your own

Preview the private defaults, then start guided setup. You don't need a checkout.

```sh
npx @mattietk/sage@preview setup --plan
npx @mattietk/sage@preview setup
```

To deploy your own changes, [build the CLI from your checkout](cli.md#install-from-source).

The [guided installer](cli.md#install-on-cloudflare) asks before provisioning and again before deployment. For a private site on an active domain it can create owner-only Access, generate and back up new secrets, provision storage and check the deployment. Open sign-up needs a GitHub OAuth application. Keep the operator directory (`~/.sage/instances/default` or your chosen `--dir`) for [diagnostics and upgrades](cli.md#resume-and-upgrade). Stop here if you used guided setup.

## Manual deployment from source

Choose one deployment method per installation. Manual setup writes a gitignored `sage.instance.json` in the checkout. Keep the tracked [Worker config](../cloudflare.config.ts) intact. For an external file, set `SAGE_INSTANCE_FILE` to its absolute path. CI can supply the JSON directly via `SAGE_INSTANCE_JSON`. Use one source at a time. Production deployment requires an explicit configuration. See [deployments](deployments.md) to update an existing hosted installation.

### 1. Pick a name, hostname and sign-in mode

Choose a new Worker name, such as `sage`. Keep the name, Durable Object classes and mode fixed once you have data. The name identifies the objects and the mode is part of their encryption context.

| | Private | Public |
| --- | --- | --- |
| Host | Your own hostname, such as `notes.example.com` | Your own hostname or `sage.<your-subdomain>.workers.dev` |
| Sign-in | [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/applications/configure-apps/self-hosted-public-app/) | Better Auth with open GitHub sign-up |
| Default workspace and AI limits | Unlimited | 3 owned workspaces, 10 chat requests per person per day, 10 background requests per workspace per day |
| Default files | 100 MB per owner, 25 MB per file | 100 MB per owner, 25 MB per file |

**Private.** In Cloudflare One, create an Access application covering the hostname and WebSockets. Limit it to the people you want. Save the team domain and audience tag. For API tokens and the [Android app](android.md), add a Bypass policy for `/api/v1/*`. For remote MCP use [Managed OAuth](mcp.md#behind-cloudflare-access-access-as-the-oauth-server). The private Worker also verifies Access, so bypassing additional paths alone does not enable them.

To remove someone from a private site, remove them from the Access policy **and** from each workspace in *Settings*. API tokens and connected apps use the bypassed `/api/v1/*`, so Access alone doesn't stop the ones they already have; removing them from the workspace does.

**Public.** Create a [GitHub OAuth app](https://github.com/settings/developers) with the callback `https://<host>/api/auth/callback/github`. Keep its client ID and secret for step 4. A public deployment admits other users immediately. Protect the hostname with a temporary Access policy if you want to stage it first.

### 2. Back up a content key

Sage encrypts workspace content with a 256-bit root key held in [Secrets Store](https://developers.cloudflare.com/secrets-store/). The Worker checks the key against a SHA-256 fingerprint in the config before it opens any data.

Generate the key into a file only you can read. This keeps it out of your shell history. Then print its fingerprint:

```sh
(
  umask 077
  set -Ce  # stop if the recovery file already exists
  openssl rand -hex 32 | tr -d '\n' > ~/sage-content-key.hex
  xxd -r -p ~/sage-content-key.hex | shasum -a 256
)
```

1. **Save the key in a password manager first.** If you lose it, nobody can read your content from storage again, Cloudflare included.
2. In the Cloudflare dashboard, open **Secrets Store**. If your account doesn't have a store yet, opening the page creates one. Add a secret named `<worker-name>-content-v1` (for example, `sage-content-v1`) with the 64 hex characters as its value and **Workers** as its scope. Don't add a trailing newline.
3. Put the store ID (`npx cf secrets-store stores list`) in `contentKey.storeId`. Put the fingerprint (the 64 hex characters before the `-`) in `contentKey.sha256`.
4. Delete the file: `rm -P ~/sage-content-key.hex` on macOS, or `shred -u` on Linux.

Never replace the key to fix a decryption error. A new key can't open existing data. [encryption.md](encryption.md) covers recovery.

### 3. Configure the Worker and storage

For a new installation, verify which Cloudflare account is active in `cf`, then run

```sh
npm run setup -- --provision
npm run instance:check
npm run db:migrate
npm run deploy -- --dry-run
```

The wizard asks for the details above, validates them, then asks before creating a new D1 database and KV namespace in that account. It records their IDs. The migration creates Better Auth tables in the selected D1. The dry run builds the Worker without publishing it. Check the hostname, Worker name and bindings. These checks cannot verify live secrets, access policies, balances or external provider permissions.

Already have D1 and KV? Run `npm run setup` without `--provision` and enter the IDs. If provisioning stopped partway, check which resources exist before retrying. Create only the missing resource with `npx cf d1 create --name sage-auth` or `npx cf kv namespaces create --title sage-oauth`. The wizard keeps an existing config. Edit it directly to make changes.

For manual setup, copy the [JSON example](../cloudflare.config.ts.example) to `sage.instance.json` and replace every placeholder. For a public service, set `deployment` to `public` and remove the entire `access` property. Keep actual secrets out of this file. Use the same migration and dry-run commands above.

### 4. First deployment

Create a file outside the repository readable only by you. Include a newly generated `BETTER_AUTH_SECRET` (`openssl rand -base64 32`). Include the last two lines only for public sign-in.

```dotenv
BETTER_AUTH_SECRET=...
GITHUB_CLIENT_ID=...
GITHUB_CLIENT_SECRET=...
```

Back up these values in your password manager. Deploy with the file and remove the local copy once it succeeds.

```sh
npm run deploy -- --secrets-file "$HOME/sage-secrets.env"
```

Open your hostname. The first sign-in creates a Sage account and personal workspace. For private installations, check from a signed-out browser that Access challenges visitors. For public installations, verify the GitHub callback and check that a second account starts in a separate workspace. Later deploys use `npm run deploy` and keep the Worker secrets. Changing `BETTER_AUTH_SECRET` signs everyone out.

### 5. Manage this instance

1. Copy your **Sage account ID** from **Settings → Account**. Add it to `"admins": ["u_…"]` in `sage.instance.json` and redeploy. For automated builds, you can set the build variable `SAGE_INSTANCE_ADMINS` to a comma-separated list instead. This variable overrides the file. On a new installation, leaving both unset disables instance access. The [two existing hosted installations](deployments.md) can also designate a verified login email. Signing up first, creating a workspace and becoming a workspace admin confer no instance rights.
2. Reload and open **Settings → Instance**. Check configured AI providers, GitHub App, analytics and storage. These indicators confirm the presence of bindings only. Test the selected model and integrations with synthetic inputs. The page contains no credentials.
3. Adjust limits and choose **Save limits**. The directory applies them to future requests, across devices and workers, without a deploy. Existing files and workspaces remain accessible. Previously counted usage stays counted. Zero storage blocks uploads unless a per-owner override applies. Zero AI requests blocks the relevant server-funded calls. On private deployments, blank workspace or AI fields mean unlimited. Uploads can be 1–25 MB. Limits cannot increase Cloudflare platform capacity.
4. Changes to bindings, sign-in, admins or secrets still require deployment. Remove an ID and redeploy to revoke it. Account deletion or reset creates a different ID. Approve only trusted plugins, especially as an administrator. They run with the signed-in browser's authority.

Sage uses encrypted SQLite attachments. An R2 bucket change needs encryption, migration and verification of existing files before switching. The admin screen keeps the backend read-only. See [encryption and recovery](encryption.md).

### Optional agent connections

GitHub token mode works without a second OAuth application. To enable browser sign-in, register a [GitHub App](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) dedicated to agent tools. Register `https://<host>/api/me/connections/callback`, install the app on selected repositories and give it read-only permissions for pull requests, issues and other required resources. Enable expiring user tokens. Add `GITHUB_MCP_CLIENT_ID` and `GITHUB_MCP_CLIENT_SECRET` as Worker secrets and set `SAGE_GITHUB_MCP=on` for builds and deploys. Leave the Better Auth login settings unchanged.

Linear and Notion use OAuth dynamic client registration with the same callback. Keep this callback behind the normal signed-in Sage route. Deployed credentials use the directory’s content key. Local development needs a stable `BETTER_AUTH_SECRET` in `.dev.vars` to encrypt credentials. Use test accounts only in development. Custom server URLs require deployed Worker network protections.

Personal agents need no extra Worker binding or D1 migration. Each workspace creates its own private settings table. Choose **Agents → New Agent → Personal** in a synced workspace. Save the page and check **Run now** before enabling a schedule.

Use [Run in background](agent-execution.md) to hand a chat draft to a personal agent. [Sharing agents](agent-sharing.md) explains how to publish reviewed instructions, give people access and approve a separate workspace schedule. [Agent tools](agent-tools.md) covers plugin authoring, connected services and local event listeners.

## Optional extras

- **Workers AI and analytics.** Set `"workersAI": false` to omit Workers AI. Analytics are off by default on a new self-hosted instance. Add `"analytics": "sage_events"` for a dedicated Analytics Engine dataset.
- **Paid models.** Set `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` as Worker secrets to fund chat for people without their own key, and to let background agents use OpenAI. On a public deployment, these requests count toward the daily allowance, but you pay for them.
- **Bigger file allowances.** Set the build variable `SAGE_FILE_QUOTA_MB_OVERRIDES` (README → Develop).
- **Automatic deploys.** Connect the repository in [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) with `npm run deploy` as the deploy command. Supply the full non-secret JSON as the build variable `SAGE_INSTANCE_JSON`. Never supply both that variable and the local file.

## Updating

Pull the latest code and apply any new migrations before deploying the code that needs them:

```sh
npm run db:migrate
npm run typecheck && npm test
npm run deploy -- --dry-run
npm run deploy
```

Never roll back to a build from before workspace encryption. It can't open encrypted data.
