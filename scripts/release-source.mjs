// The application source a CLI package installs, read from this checkout.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { inRelease, releaseRoots, serializeRelease } from '../cli/release.mjs';

export const cliFiles = ['access.mjs', 'client.mjs', 'installer-cf.mjs', 'installer-secrets.mjs', 'installer-wizard.mjs',
  'installer.mjs', 'listen.mjs', 'mirror.mjs', 'profiles.mjs', 'release.mjs', 'sage.mjs', 'secret-bridge.mjs', 'verify-install.mjs'];

export function releaseSource() {
  const files = new Map();
  function add(path) {
    if (!inRelease(path)) return;
    const info = lstatSync(path);
    if (info.isDirectory()) {
      for (const child of readdirSync(path)) add(path + '/' + child);
    } else {
      if (!info.isFile() || path !== 'LICENSE' && !/\.(?:tsx?|css|html|svg|webmanifest|sql|webp|md|json|js)$/.test(path) ||
          !path.split('/').every(part => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part)))
        throw new Error('Unexpected application file: ' + path);
      files.set(path, readFileSync(path));
    }
  }
  for (const path of releaseRoots) add(path);
  return serializeRelease(files);
}
