import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CliError, ask, identity, interactive, originOf, pair, readStdin, request, usage, validateToken } from './client.mjs';

const directory = join(homedir(), '.sage');
const file = join(directory, 'profiles.json');

function profileError(message) {
  throw new CliError(message, 5);
}

function profileName(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(value))
    usage('Choose a profile name with 1–64 letters, digits, underscores, dots or hyphens, starting with a letter or digit.');
  return value;
}

function readProfiles() {
  try {
    const { active, profiles } = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(profiles) || (active !== null && !profiles.some(p => p.name === active))) throw new Error();
    for (const p of profiles) {
      profileName(p.name);
      if (p.origin !== originOf(p.origin) || !p.userId || !p.workspaceId || !p.key) throw new Error();
    }
    return { active, profiles };
  } catch (error) {
    if (error.code === 'ENOENT') return { active: null, profiles: [] };
    profileError('Cannot read ' + file + '. Restore or repair the profile list.');
  }
}

function editProfiles(edit) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const lock = file + '.lock';
  try { mkdirSync(lock, { mode: 0o700 }); } catch {
    profileError('Cannot lock the profile list. Check permissions and other Sage commands before removing ' + lock);
  }
  try {
    const list = readProfiles();
    edit(list);
    const pending = join(lock, 'pending');
    writeFileSync(pending, JSON.stringify(list, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(pending, file);
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

// The credential lookup itself is bound to the exact target. Editing the file
// must never send a stored token to a different host, even on the first request.
async function credential(profile, operation, token) {
  const { key, origin, userId, workspaceId, tokenId } = profile;
  const account = createHash('sha256').update(JSON.stringify([key, origin, userId, workspaceId, tokenId])).digest('hex');
  try {
    const { Entry } = await import('@napi-rs/keyring');
    const entry = new Entry('Sage CLI', account, { linux: { store: 'secret-service' } });
    if (operation === 'save') return entry.setPassword(token);
    if (operation === 'remove') return entry.deletePassword();
    return entry.getPassword();
  } catch {
    profileError('OS credential store unavailable. Install optional CLI dependencies, unlock your keychain, or use SAGE_URL with SAGE_TOKEN or --token-stdin.');
  }
}

function findProfile(list, name) {
  if (!name) profileError('No active profile. Run sage connect or sage use NAME.');
  const profile = list.profiles.find(p => p.name === profileName(name));
  if (!profile) profileError('Unknown profile. Run sage profiles.');
  return profile;
}

function checkNew(list, name) {
  if (list.profiles.some(p => p.name === name))
    profileError('Profile already exists. Choose another name with --as, or remove the existing profile first.');
}

export function profileList() {
  const list = readProfiles();
  return list.profiles.map(({ name, origin, workspaceId, workspaceName, userId }) => ({
    name, origin, userId, workspaceId, workspaceName, active: list.active === name,
  }));
}

export function useProfile(name) {
  editProfiles(list => { list.active = findProfile(list, name).name; });
}

async function loadToken(profile) {
  const token = await credential(profile, 'load');
  if (!token) profileError('Missing profile credential. Check your keychain or connect with a new profile.');
  return validateToken(token);
}

export async function removeProfile(name, revoke) {
  const profile = findProfile(readProfiles(), name);
  if (revoke) {
    const result = await request({ origin: profile.origin, token: await loadToken(profile) }, '/cli/revoke', {});
    if (result?.ok !== true) profileError('Sage did not confirm revocation. Check Settings → Agents & API.');
  }
  await credential(profile, 'remove');
  editProfiles(list => {
    list.profiles = list.profiles.filter(p => p.key !== profile.key);
    // Never silently switch where a script writes when its current profile disappears.
    if (!list.profiles.some(p => p.name === list.active)) list.active = null;
  });
}

async function tokenInput() {
  if (process.stdin.isTTY) usage('Pipe a workspace token into --token-stdin. Use --token-prompt for hidden terminal input.');
  return validateToken((await readStdin()).trim());
}

function status(connection, info) {
  return {
    profile: connection.name ?? null, origin: connection.origin, userId: info.user.id, userName: info.user.name,
    workspaceId: info.workspaceId, workspaceName: info.workspaceName ?? info.workspaceId, scope: info.scope,
  };
}

export async function connect({ origin, name, manual, fromStdin, noBrowser, noSave }) {
  origin = originOf(origin);
  if (manual && fromStdin) usage('Choose --token-stdin or --token-prompt.');
  if (!noSave) {
    const parsed = new URL(origin);
    const alias = parsed.hostname === '[::1]' ? 'ipv6-localhost' : parsed.hostname;
    name = profileName(name ?? (alias + (parsed.port ? '-' + parsed.port : '')).slice(0, 64));
    checkNew(readProfiles(), name);
  }
  const browser = !manual && !fromStdin;
  const token = browser ? await pair(origin, noBrowser) :
    fromStdin ? await tokenInput() : validateToken(await ask('Workspace token (hidden)  ', true));
  const connection = { origin, token };
  let saved = false;
  try {
    const info = await identity(connection);
    const result = status(connection, info);
    if (!noSave) {
      const profile = { name, origin, key: randomUUID(), userId: result.userId, workspaceId: result.workspaceId,
        workspaceName: result.workspaceName, tokenId: info.tokenId };
      await credential(profile, 'save', token);
      try {
        editProfiles(list => {
          checkNew(list, name);
          list.profiles.push(profile);
          list.active = name;
        });
        saved = true;
      } catch (error) {
        await credential(profile, 'remove');
        throw error;
      }
    }
    return { ...result, profile: saved ? name : null, saved };
  } finally {
    // Only clean up a grant that this process just requested, never a pasted token.
    if (browser && !saved) {
      const reply = await request(connection, '/cli/revoke', {}).catch(() => null);
      if (reply?.ok !== true) console.error('Could not revoke the temporary grant. Remove it in Sage Settings → Agents & API.');
    }
  }
}

export async function selectConnection({ name, fromStdin, write }) {
  const namespace = process.env.SAGE_CLI_NAMESPACE || 'SAGE';
  const base = process.env[namespace + '_URL'];
  const token = process.env[namespace + '_TOKEN'];
  if (name && fromStdin) usage('Use either --profile or --token-stdin.');
  if (!name && (fromStdin || base !== undefined || token !== undefined)) {
    if (!base || (!fromStdin && !token) || (fromStdin && token !== undefined))
      usage('Supply a complete URL and token pair, or a URL and --token-stdin. Never mix credential sources.');
    const origin = originOf(base);
    return { origin, token: fromStdin ? await tokenInput() : validateToken(token) };
  }
  const list = readProfiles();
  if (write && !name && list.profiles.length > 1 && !interactive())
    usage('Multiple profiles. Select one with --profile NAME for unattended writes.');
  const profile = findProfile(list, name ?? list.active);
  return { ...profile, token: await loadToken(profile) };
}

export async function liveStatus(connection) {
  return status(connection, await identity(connection));
}
