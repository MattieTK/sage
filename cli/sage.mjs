#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { ask, identity, interactive, readStdin, request, usage } from './client.mjs';
import { connect, liveStatus, profileList, removeProfile, selectConnection, useProfile } from './profiles.mjs';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const hasInstaller = existsSync(new URL('./installer.mjs', import.meta.url));
const hosted = 'https://sage.tk.gg';
const args = process.argv.slice(2);
const help = [
  'Sage ' + version + ' · sage [--profile NAME] [--json] COMMAND',
  '',
  'Connections',
  '  connect [URL] [--as NAME]     approve one workspace in the browser (default ' + hosted + ')',
  '    --no-browser                show the link without opening it',
  '    --token-prompt              enter a workspace token privately instead',
  '    --token-stdin               read a workspace token from a pipe instead',
  '    --no-save                   verify only, without creating a profile',
  '  profiles                      show saved connections (* active)',
  '  use NAME                      activate a saved profile',
  '  forget NAME                   remove the local credential only',
  '  revoke NAME                   revoke that token in Sage and forget it',
  '  status                        check the current workspace and permission',
  '  whoami                        full identity from the current workspace',
  '',
  'Workspace',
  '  search QUERY [--limit N]      e.g. sage search "@todo @overdue"',
  '    --within QUERY [--offset N] check pages matching a second query',
  '  page ID|TITLE                 read a page as Markdown with block IDs',
  '  add PAGE [MARKDOWN]           append to a page (also accepts stdin)',
  '  journal [DATE]                read a day (default today)',
  '  journal add [MARKDOWN]        append to today’s journal',
  '  new TITLE [--in COLLECTION] [MARKDOWN]   create a page',
  '  capture [TEXT] [--to TARGET]  capture a note to a page, today or tomorrow',
  '  mirror DIR                    export pages as editable Markdown',
  '  push FILE|DIR...              apply mirror edits with revision checks',
  '  export                        write workspace states as JSON (excludes attachments)',
  '',
  'Agents',
  '  tools                         list tools available to this credential',
  '  call TOOL [JSON]              invoke a tool (also accepts JSON on stdin)',
  '  listen AGENT [-- PROGRAM ARGS...]  stream events as JSON lines or send them to a handler',
  '',
  '  guide                         show the packaged usage guide',
  '',
  ...(hasInstaller ? [
    'Cloudflare',
    '  setup [--plan]                set up a new installation',
    '  doctor                        inspect an installation',
    '  upgrade [--plan]              update an installation',
    '',
  ] : []),
  'Scripts may set SAGE_URL and SAGE_TOKEN together or use SAGE_URL with --token-stdin.',
  'Use --profile NAME to select a stored credential independently of environment variables.',
].join('\n');

// Everything after -- belongs to the caller, including flags passed to a listener's program.
function option(flag, takesValue = false) {
  const index = args.indexOf(flag);
  if (index < 0 || (args.includes('--') && index > args.indexOf('--'))) return;
  args.splice(index, 1);
  if (!takesValue) return true;
  if (!args[index] || args[index].startsWith('--')) usage('Expected a value for ' + flag);
  return args.splice(index, 1)[0];
}
const json = !!option('--json');
// Notes, filenames, workspace labels and even tool descriptions may be supplied by others.
function print(text) {
  console.log(process.stdout.isTTY ? text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '') : text);
}

function out(value, human = value) {
  if (json) console.log(JSON.stringify(value));
  else if (typeof human === 'string') print(human);
  else console.log(JSON.stringify(human, null, 2));
}

function describe(info) {
  return (info.profile ? info.profile + ' · ' : '') + info.workspaceName + ' on ' + info.origin +
    ' · ' + (info.scope === 'write' ? 'Read and write' : 'Read only');
}

async function firstRun() {
  console.error('Welcome to Sage\n\n  1  Use Sage at sage.tk.gg\n  2  Connect to another Sage instance\n' +
    (hasInstaller ? '  3  Set up Sage on my Cloudflare account\n' : ''));
  const prompt = hasInstaller ? 'Choose 1, 2 or 3' : 'Choose 1 or 2';
  const choice = await ask(prompt + '  ');
  if (hasInstaller && choice === '3') return 'setup';
  if (choice === '2') args.push(await ask('Sage address  '));
  else if (choice !== '1') usage(prompt + '.');
  return 'connect';
}

function numericFlag(flag, min) {
  const input = option(flag, true);
  if (input === undefined) return;
  const n = Number(input);
  if (!Number.isSafeInteger(n) || n < min) usage('Invalid value for ' + flag);
  return n;
}

async function main() {
  if (!args.length && (!interactive() || json)) usage('Choose a command. Run sage help.');
  const installer = ['setup', 'doctor', 'upgrade'];
  const name = !installer.includes(args[0]) && option('--profile', true);
  const fromStdin = !installer.includes(args[0]) && !!option('--token-stdin');
  if (!args.length && (name || fromStdin)) usage('Choose a command. Run sage help.');
  const command = args.shift() ?? (profileList().length ? 'status' : await firstRun());
  if (command === 'guide') {
    if (args.length || name || fromStdin) usage('Usage: sage guide');
    const guide = readFileSync(new URL('./README.md', import.meta.url), 'utf8');
    return json ? console.log(JSON.stringify({ guide })) : print(guide.trimEnd());
  }
  if (installer.includes(command)) {
    if (!hasInstaller) usage('This preview supports existing Sage workspaces only.');
    if (name || fromStdin) usage('Operator commands do not use workspace credentials.');
    const { runInstaller } = await import('./installer.mjs');
    const deployed = await runInstaller(command, args, { json });
    if (command === 'setup' && deployed?.origin && !json && interactive() &&
        /^y(es)?$/i.test(await ask('Connect a workspace now? [y/N] '))) {
      const alias = await ask('Profile name (Enter to use the host)  ');
      const result = await connect({ origin: deployed.origin, name: alias || undefined });
      out(result, 'Connected · ' + describe(result));
    }
    return;
  }
  if (['help', '--help', '-h'].includes(command)) return out({ help }, help);
  if (['--version', '-v', 'version'].includes(command)) return out({ version }, version);
  if (command === 'connect') {
    const alias = option('--as', true);
    const manual = !!option('--token-prompt');
    const noBrowser = !!option('--no-browser');
    const noSave = !!option('--no-save');
    if (name || args.length > 1 || args[0]?.startsWith('-') || (alias && noSave))
      usage('Usage: sage connect [URL] [--as NAME] [--no-browser] [--token-stdin | --token-prompt] [--no-save]');
    // A manual token must have an explicit destination, never an inferred host.
    if ((manual || fromStdin) && !args[0]) usage('Supply the instance URL when connecting with a token.');
    const result = await connect({ origin: args[0] ?? hosted, name: alias, manual, fromStdin, noBrowser, noSave });
    return out(result, (result.saved ? 'Connected · ' : 'Verified without saving · ') + describe(result));
  }
  if (['profiles', 'use', 'forget', 'revoke'].includes(command)) {
    if (name || fromStdin || args.length !== (command === 'profiles' ? 0 : 1)) usage('Use sage profiles, use NAME, forget NAME or revoke NAME.');
    if (command === 'profiles') {
      const profiles = profileList();
      return out(profiles, profiles.map(p => (p.active ? '* ' : '  ') + p.name + ' · ' + p.workspaceName + ' on ' + p.origin).join('\n') || 'No profiles. Run sage connect.');
    }
    if (command === 'use') useProfile(args[0]);
    else await removeProfile(args[0], command === 'revoke');
    const verbs = { use: 'Using ', forget: 'Forgot locally · ', revoke: 'Revoked and forgot ' };
    return out({ command, profile: args[0] }, verbs[command] + args[0]);
  }
  const write = ['new', 'capture', 'push', 'add', 'call'].includes(command) || (command === 'journal' && args[0] === 'add');
  if (!write && !['whoami', 'status', 'tools', 'listen', 'search', 'page', 'journal', 'mirror', 'export'].includes(command))
    usage('Unknown command. Run sage help.');
  // Reject misspelled selection flags before writing anything to a default workspace.
  // Use -- before arbitrary text that begins with two hyphens.
  const allowed = { capture: ['--to'], new: ['--in'], search: ['--within', '--limit', '--offset'] };
  const separator = args.indexOf('--');
  const flags = new Set();
  for (const arg of args.slice(0, separator < 0 ? args.length : separator)) {
    if (!arg.startsWith('--')) continue;
    if (flags.has(arg) || !allowed[command]?.includes(arg)) usage('Unknown or duplicate option. Run sage help.');
    flags.add(arg);
  }
  if (['status', 'whoami', 'tools', 'export'].includes(command) && args.length) usage('Unexpected argument. Run sage help.');
  const connection = await selectConnection({ name, fromStdin, write });
  const positional = () => { if (args.includes('--')) args.splice(args.indexOf('--'), 1); };
  if (!allowed[command] && command !== 'listen') positional();
  const tool = (toolName, params = {}) => request(connection, '/tools/' + toolName, params);
  const input = () => fromStdin ? '' : readStdin();
  switch (command) {
    case 'status': {
      const info = await liveStatus(connection);
      return out(info, describe(info));
    }
    case 'whoami':
      return out(await identity(connection));
    case 'tools': {
      const tools = await request(connection, '/tools');
      return out(tools, tools.map(t => t.name.padEnd(24) + ' ' + t.description.split('. ')[0]).join('\n'));
    }
    case 'call': {
      if (!/^[a-z_]+$/.test(args[0] ?? '') || args.length > 2) usage('Usage: sage call TOOL [JSON]');
      let body;
      try { body = JSON.parse(args[1] ?? ((await input()) || '{}')); } catch { usage('Invalid tool JSON.'); }
      return out(await tool(args[0], body));
    }
    case 'listen': {
      const [agent, separator, ...program] = args;
      if (!agent || (args.length > 1 && (separator !== '--' || !program.length))) usage('Usage: sage listen AGENT [-- PROGRAM ARGS...]');
      const { listen } = await import('./listen.mjs');
      return listen(connection.origin, connection.token, agent, program);
    }
    case 'search': {
      const limit = numericFlag('--limit', 1);
      const within_pages = option('--within', true);
      const offset = numericFlag('--offset', 0);
      positional();
      if (!args.length || (!within_pages && offset !== undefined)) usage('Usage: sage search QUERY [--limit N] [--within QUERY [--offset N]]');
      const result = await tool('search', { query: args.join(' '), limit, within_pages, offset });
      if (json) return out(result);
      for (const p of result.pages) {
        print('📄 ' + p.title + '  [' + p.collection + ']  ' + p.id);
        for (const line of p.lines ?? []) print('  • ' + line.text + ' (' + line.id + ')');
      }
      for (const line of result.lines ?? []) print((line.type === 'task' ? '[' + line.status + ']' : '•') + ' ' + line.text + '   — ' + line.page + ' (' + line.id + ')');
      if (result.nextOffset !== undefined) console.log('… ' + result.total + ' total · continue with --offset ' + result.nextOffset);
      else if (!within_pages && result.total > result.pages.length + result.lines.length) console.log('… ' + result.total + ' total');
      return;
    }
    case 'page': {
      if (!args.length) usage('Usage: sage page ID|TITLE');
      const result = await tool('get_page', { page: args.join(' '), backlinks: false });
      return out(result, result.markdown);
    }
    case 'add': {
      const page = args.shift();
      const markdown = args.join(' ') || (await input());
      if (!page || !markdown.trim()) usage('Usage: sage add PAGE [MARKDOWN]');
      return out(await tool('insert_markdown', { page, markdown }));
    }
    case 'journal': {
      if (args[0] === 'add') {
        const md = args.slice(1).join(' ') || (await input());
        if (!md.trim()) usage('Usage: sage journal add [MARKDOWN]');
        return out(await tool('add_to_journal', { markdown: md.trim().startsWith('-') ? md : '- ' + md.trim() }));
      }
      const result = await tool('get_journal', { date: args[0] });
      return out(result, result.markdown || '(empty)');
    }
    case 'new': {
      const collection = option('--in', true);
      positional();
      const title = args.shift();
      if (!title) usage('Usage: sage new TITLE [--in COLLECTION] [MARKDOWN]');
      const markdown = args.join(' ') || (await input()) || undefined;
      return out(await tool('create_page', { title, collection, markdown }));
    }
    case 'capture': {
      const target = option('--to', true);
      positional();
      const text = (args.join(' ') || (await input())).trim();
      if (!text) usage('Usage: sage capture [TEXT] [--to PAGE|today|tomorrow]');
      return out(await request(connection, '/capture', { text, ...(target ? { target } : {}) }));
    }
    case 'mirror':
    case 'push': {
      const { runMirror } = await import('./mirror.mjs');
      const info = await identity(connection);
      const result = await runMirror(command, args, { tool, origin: connection.origin, userId: info.user.id, workspaceId: info.workspaceId });
      return out(result, result.message ?? result);
    }
    case 'export':
      return out(await request(connection, '/export'));
  }
}

main().catch(error => {
  const code = error.exitCode ?? 1;
  const message = String(error.message ?? error).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
  console.error(json ? JSON.stringify({ error: message, code }) : 'sage: ' + message);
  process.exitCode = code;
});
