# Sage CLI

Connect to a Sage workspace, search and edit notes, or install Sage on your Cloudflare account. Requires Node.js 22.18+ on the 22.x line or Node.js 24+ and npm.

```sh
npm install --global @mattietk/sage@preview
sage
```

To run a command without installing the CLI, use `npx @mattietk/sage@preview` in place of `sage`, for example `npx @mattietk/sage@preview setup --plan`.

Run `sage` in a terminal for the first-run menu, `sage help` for commands or `sage guide` to reopen this guide. To connect, run

```sh
sage connect https://notes.example.org --as work
sage --profile work status
sage --profile work search "@todo @overdue"
```

Omit the URL for hosted Sage at `https://sage.tk.gg`. In your browser, verify that the code matches the one in your terminal, choose a workspace and allow access. Read-only is the default. Choose read and write to capture or edit. Only approve a connection you started. You can also copy the command from **Settings → Agents & API**.

Use `--no-browser` for a remote terminal. On an older instance, supply the URL and `--token-prompt` for a hidden workspace token prompt. Saved profiles need an unlocked OS credential store and the optional keyring dependency. Scripts can supply `SAGE_URL` and `SAGE_TOKEN` together or pipe a token to `sage status --token-stdin` with `SAGE_URL` set. Never put credentials in arguments.

```sh
sage profiles
sage use work
sage capture "Invite Maya to the launch review"
sage search launch --within "@modified_at=thisweek" --json
sage tools
sage journal
sage mirror ./notes
sage push "./notes/Notes/Launch.md"
```

Use a new or empty directory for each Markdown snapshot. The mirror contains plaintext workspace content. Keep its hidden metadata. Resolve edits against a fresh copy if a revision changes. Use `sage revoke work` to invalidate the workspace token and remove the local profile. `sage forget work` removes only the local credential.

## Cloudflare

```sh
sage setup --plan --host notes.example.org
sage setup
sage doctor
sage upgrade --plan
```

For Cloudflare setup, use Node.js 22.19+ on the 22.x line or 24+. Setup downloads the Sage source that matches this CLI from [GitHub](https://github.com/MattieTK/sage), checks it against the digest in the package, installs its locked dependencies using npm and runs its own Cloudflare CLI. You don’t need Git or a separate `cf`. A CLI built from a checkout uses that checkout’s source instead. Cloudflare charges may apply.

### Private installation

1. Use an active Cloudflare domain. Have permission to manage Workers, DNS, Zero Trust, Secrets Store, KV and D1.
2. Run `sage setup`. Sign in to Cloudflare if prompted. Select the account, hostname and owner email. Sage checks for collisions before provisioning. If the account has no Cloudflare One team, setup creates one. If it has no Secrets Store, setup opens the Cloudflare page that creates it and continues when it’s ready.
3. Check the plan and confirm. Sage verifies a recovery backup in your OS credential store before creating the content secret. It configures owner-only Access, a separate token API path, D1 and KV. Review the dry run before confirming deployment.
4. Open the new site and sign in. To manage instance settings, add your Sage account ID from Settings → Account to the `admins` array in `sage.instance.json`, then run `sage upgrade` for that directory.

### Public registration

Use `sage setup --public --host notes.example.org --secrets-file /private/path/worker.env` only if anyone with GitHub should be able to sign up. Register a GitHub OAuth application with callback `https://notes.example.org/api/auth/callback/github`, replacing the example hostname in both places. Create a private file outside source control with one KEY=value per line. Set `BETTER_AUTH_SECRET` to a newly generated random secret of at least 32 characters. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` from the OAuth app. Back up those credentials separately. On POSIX use `chmod 600` on the file. For a workers.dev address, use the Worker name as the first label and set `CLOUDFLARE_API_TOKEN` for the account subdomain check.

### Recovery and updates

Keep the operator directory (`~/.sage/instances/default` or your own `--dir PATH`) and a separate secure copy of the recovery entry under **Sage installation recovery**. A lost content key cannot be replaced. On POSIX, `--recovery-file PATH` explicitly creates a plaintext backup with mode 600 in a directory you own outside a repository. Protect it accordingly.

Resume interrupted setup with `sage setup` and the same directory. Verify resource IDs before confirming recovery. If the deployment is recorded but verification failed, allow time for DNS propagation and run `sage doctor`. Updating the CLI leaves your Worker unchanged. Review `sage upgrade --plan` before running `sage upgrade`. Always use the same `--dir` for a given installation.
