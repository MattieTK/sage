# Contributing to Sage

For a bug report, describe what you expected, what happened and how to reproduce it in a sample workspace. Include the browser or CLI version and operating system. Use the [private reporting route](SECURITY.md) for potential vulnerabilities.

## Run a local copy

Use Node.js 24 and npm. The [setup guide](docs/setup.md#run-it-locally) covers other supported versions and GitHub sign-in. The development server listens on all interfaces and sample sign-in accepts every request. Use a trusted network and synthetic data.

```sh
npm ci
npm run db:migrate:local
SAGE_DEV_ACCESS=on SAGE_DEV_AI=off npm run dev
```

This runs with a local database and AI disabled. Keep credentials, recovery backups, real workspace exports and instance profiles out of Git. Check screenshots and logs before sharing them.

## Send a change

Keep the pull request focused. Explain the user-visible behaviour, how you tested it and any effect on existing installations or offline data. Include a regression test for a bug fix. Run the following checks from the repository root.

```sh
npm run typecheck
npm test
```

For installer or packaging changes, run `npm run cli:pack` followed by `node scripts/verify-cli.mjs`. This tests extraction and the offline setup plan without provisioning a site. Update the [setup guide](docs/setup.md) and example configuration when deployment requirements change.

Contributions use the [MIT licence](LICENSE). Record each new third-party asset’s source and licence in [the notices](THIRD_PARTY_NOTICES.md).
