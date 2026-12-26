import { describe, expect, it } from 'vitest';
import { appEvent, clientBucket, knownClient, scrubIntent, INTENT_MAX } from '../shared/analytics';

describe('agent intents', () => {
  it('keep what kind of task it is', () => {
    expect(scrubIntent('weekly review')).toBe('weekly review');
    expect(scrubIntent('  filing   meeting\nnotes ')).toBe('filing meeting notes');
    expect(scrubIntent('Planning tomorrow')).toBe('Planning tomorrow');
    // acronyms and "I" aren't names
    expect(scrubIntent('checking MCP tools I added')).toBe('checking MCP tools I added');
    expect(scrubIntent("tidying someone's tasks")).toBe("tidying someone's tasks");
  });

  it('take out what could identify someone', () => {
    expect(scrubIntent('emailing ada@example.com about the launch')).toBe('emailing [email] about the launch');
    expect(scrubIntent('calling +44 20 7946 0958 back')).toBe('calling [number] back');
    expect(scrubIntent('opening https://example.com/private?x=1 for notes')).toBe('opening [url] for notes');
    expect(scrubIntent('summarizing the meeting with Grace Hopper')).toBe('summarizing the meeting with [name]');
    expect(scrubIntent('moving [[Secret project]] to done')).toBe('moving [page] to done');
    expect(scrubIntent('editing ((a1b2c3d4)) line')).toBe('editing [block] line');
    expect(scrubIntent('adding "buy flowers for mum" to the journal')).toBe('adding [text] to the journal');
    expect(scrubIntent("adding 'call the doctor' as a task")).toBe('adding [text] as a task');
    expect(scrubIntent('assigning tasks to @grace')).toBe('assigning tasks to [mention]');
    expect(scrubIntent('tagging #health notes')).toBe('tagging [tag] notes');
    expect(scrubIntent('reading page k3j4h5g6f7 again')).toBe('reading page [id] again');
    expect(scrubIntent('planning the trip on 2026-11-09')).toBe('planning the trip on [number]');
  });

  it('are short, plain text, and only text', () => {
    expect(scrubIntent(undefined)).toBe('');
    expect(scrubIntent(42)).toBe('');
    expect(scrubIntent({ intent: 'x' })).toBe('');
    expect(scrubIntent('a\u0000b')).toBe('a b');
    const long = scrubIntent('review '.repeat(100));
    expect(long.length).toBeLessThanOrEqual(INTENT_MAX + 1);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('agent apps', () => {
  it('are named only when well known', () => {
    expect(clientBucket('claude-code')).toBe('Claude Code');
    expect(clientBucket('Claude')).toBe('Claude');
    expect(clientBucket('ChatGPT')).toBe('ChatGPT');
    expect(clientBucket('Cursor/1.2 (darwin)')).toBe('Cursor');
    expect(clientBucket('sage-cli')).toBe('Sage CLI');
    // a token's name is whatever its owner typed
    expect(clientBucket("Grace's laptop script")).toBe('Other');
    expect(knownClient('my script')).toBeNull();
  });
});

describe('app events', () => {
  it('pass when the event and its values are on the list', () => {
    expect(appEvent({ event: 'app.open', name: 'account', detail: 'phone' })).toEqual({ event: 'app.open', name: 'account', detail: 'phone', outcome: undefined });
    expect(appEvent({ event: 'app.route', name: 'journal' })).toMatchObject({ event: 'app.route', name: 'journal' });
    expect(appEvent({ event: 'app.agent_open' })).toMatchObject({ event: 'app.agent_open' });
    expect(appEvent({ event: 'app.agent_tool', name: 'get_page', outcome: 'ok' })).toMatchObject({ name: 'get_page', outcome: 'ok' });
    expect(appEvent({ event: 'app.agent_tool', name: 'plugin', outcome: 'error' })).toMatchObject({ name: 'plugin', outcome: 'error' });
    expect(appEvent({ event: 'app.import', name: 'logseq', outcome: 'ok' })).toMatchObject({ name: 'logseq' });
  });

  it('are dropped otherwise', () => {
    expect(appEvent(null)).toBeNull();
    expect(appEvent('app.open')).toBeNull();
    expect(appEvent({ event: 'app.made_up' })).toBeNull();
    expect(appEvent({ event: 'toString' })).toBeNull();
    expect(appEvent({ event: 'app.route', name: 'My secret page' })).toBeNull();
    expect(appEvent({ event: 'app.route' })).toBeNull();
    expect(appEvent({ event: 'app.agent_open', name: 'x' })).toBeNull();
    expect(appEvent({ event: 'app.agent_tool', name: 'my_plugin_tool', outcome: 'ok' })).toBeNull();
    expect(appEvent({ event: 'app.agent_tool', name: 'get_page' })).toBeNull();
    expect(appEvent({ event: 'app.palette', name: 'jump', outcome: 'ok' })).toBeNull();
    expect(appEvent({ event: 'app.open', name: 'account', detail: 'ada@example.com' })).toBeNull();
  });
});
