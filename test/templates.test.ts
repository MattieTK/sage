import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { AGENT_FIELDS, AGENTS_COLLECTION, BACKGROUND_MODELS, DEFAULT_BACKGROUND_MODEL, agentConfig, ensureAgentsCollection } from '../shared/agents';

function mk() {
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => [{ id: 'u1', name: 'Ada', handle: 'ada', role: 'owner' }]);
  return { store, ws };
}

describe('collection templates', () => {
  it('a page made any way in a templated collection starts from the template', () => {
    const { store, ws } = mk();
    const c = ws.createCollection({ name: 'Reading', fields: [{ id: 'status', label: 'Status', type: 'text' }], template: { icon: 'ti-book', props: { status: 'to read' }, markdown: '- Why I want to read it' } });
    const p = ws.createPage({ collectionId: c.id, title: 'Dune' });
    expect(p.icon).toBe('ti-book');
    expect(p.props.status).toBe('to read');
    expect(store.childrenOf(p.id, null).map((b) => b.text)).toEqual(['Why I want to read it']);
  });

  it('what the creator passes wins over the template, by label or id', () => {
    const { store, ws } = mk();
    const c = ws.createCollection({ name: 'Reading', fields: [{ id: 'status', label: 'Status', type: 'text' }], template: { props: { status: 'to read' }, markdown: '- template' } });
    const p = ws.createPage({ collectionId: c.id, title: 'Dune', props: { Status: 'reading' }, markdown: '- my own notes' });
    expect(p.props.status).toBe('reading');
    expect(store.childrenOf(p.id, null).map((b) => b.text)).toEqual(['my own notes']);
  });

  it('every new page in the Agents collection is a switched-off agent in the creator’s time zone', () => {
    const { ws } = mk();
    ensureAgentsCollection(ws);
    const p = ws.createPage({ collectionId: AGENTS_COLLECTION, title: '' });
    expect(p.props[AGENT_FIELDS.enabled]).toBe(false);
    expect(p.props[AGENT_FIELDS.model]).toBe(DEFAULT_BACKGROUND_MODEL);
    expect(p.props[AGENT_FIELDS.schedule]).toBe('weekdays at 8:30');
    expect(p.props[AGENT_FIELDS.timezone]).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it('refreshes old agent choices without writing to synced pages or changing a custom template', () => {
    const { store, ws } = mk();
    const old = '@cf/zai-org/glm-5.3-flash';
    const model = AGENT_FIELDS.model;
    const c = ensureAgentsCollection(ws);
    const page = ws.createPage({ collectionId: c.id, title: 'Existing' });
    ws.updateCollection(c.id, {
      fields: c.fields.map((f) => f.id === model ? { ...f, choices: [{ id: old, label: 'Retired' }] } : f),
      template: { props: { [model]: old, [AGENT_FIELDS.schedule]: 'every 2 hours' }, markdown: '- Custom job' },
    });
    ws.updatePage(page.id, { props: { ...page.props, [model]: old } });
    const states = store.allStates();
    const replica = new Store();
    replica.mergeStates(states, 'load');
    const view = replica.collection(c.id)!;
    expect(view.fields.find((f) => f.id === model)?.choices?.map((m) => m.id)).toEqual(BACKGROUND_MODELS.map((m) => m.id));
    expect(view.template?.markdown).toBe('- Custom job');
    expect(replica.page(page.id)?.props[model]).toBe(DEFAULT_BACKGROUND_MODEL);
    expect(replica.page(page.id)).toBe(replica.pagesIn(c.id)[0]);
    expect(agentConfig(replica, 'w', replica.pages.get(page.id)!).model).toBe(DEFAULT_BACKGROUND_MODEL);
    expect(replica.allStates()).toEqual(states);
    const next = ws.createPage({ collectionId: c.id, title: 'New' });
    expect(next.props).toMatchObject({ [model]: DEFAULT_BACKGROUND_MODEL, [AGENT_FIELDS.schedule]: 'every 2 hours' });
    for (const chosen of BACKGROUND_MODELS) {
      ws.setProp(page.id, model, chosen.label);
      expect(agentConfig(store, 'w', store.page(page.id)!).model).toBe(chosen.id);
    }
    expect(() => ws.setProp(page.id, model, 'unsupported')).toThrow('Workers AI');
  });

  it('projects reasoning on existing OpenAI agents and leaves Workers AI settings alone', () => {
    const { store, ws } = mk();
    const c = ensureAgentsCollection(ws);
    const { model, reasoning } = AGENT_FIELDS;
    ws.updateCollection(c.id, { fields: c.fields.filter(f => f.id !== reasoning) });
    const page = ws.createPage({ collectionId: c.id, title: 'Planner', props: { [model]: 'gpt-6-luna' } });
    const config = () => agentConfig(store, 'w', store.pages.get(page.id)!);
    expect(store.collection(c.id)?.fields.find(f => f.id === reasoning)?.choices?.map(c => c.label))
      .toEqual(['None', 'Low', 'Medium', 'High', 'Extra high', 'Max']);
    expect(store.page(page.id)?.props[reasoning]).toBe('low');
    expect(store.pages.get(page.id)?.props[reasoning]).toBeUndefined();
    expect(config()).toMatchObject({ model: 'gpt-6-luna', reasoning: 'low' });
    ws.setProp(page.id, reasoning, 'Extra high');
    expect(config().reasoning).toBe('xhigh');
    ws.setProp(page.id, model, DEFAULT_BACKGROUND_MODEL);
    expect(config().reasoning).toBeUndefined();
    ws.setProp(page.id, model, 'gpt-6.1-terra');
    expect(config()).toMatchObject({ model: 'gpt-6.1-terra', reasoning: 'xhigh' });
  });

  it('an Agents collection from before templates gets one', () => {
    const { store, ws } = mk();
    ws.createCollection({ id: AGENTS_COLLECTION, name: 'Agents' });
    expect(store.collection(AGENTS_COLLECTION)?.template).toBeFalsy();
    ensureAgentsCollection(ws);
    expect(store.collection(AGENTS_COLLECTION)?.template?.props?.[AGENT_FIELDS.enabled]).toBe(false);
  });
});

describe('text written by agents', () => {
  it('only clears a property on an explicit null, never on missing tool input', async () => {
    const { store, ws } = mk();
    const { runTool } = await import('../shared/tools');
    const c = ws.createCollection({ name: 'Projects', fields: [{ id: 'tags', label: 'Tags', type: 'tag' }] });
    const page = ws.createPage({ collectionId: c.id, title: 'Plans' });
    const args = { page: page.id, property: 'Tags' };
    await runTool(ws, 'set_property', { ...args, value: ['red', 'blue'] });
    await expect(runTool(ws, 'set_property', args)).rejects.toThrow('Provide a value');
    expect(store.page(page.id)?.props.tags).toEqual(['red', 'blue']);
    await runTool(ws, 'set_property', { ...args, value: null });
    expect(store.page(page.id)?.props.tags).toBeUndefined();
  });

  it('turns ids written as mentions or page links into real references, and leaves everything else alone', async () => {
    const { store, ws } = mk();
    const { normalizeAgentText, runTool } = await import('../shared/tools');
    const c = ws.createCollection({ name: 'Projects' });
    const page = ws.createPage({ collectionId: c.id, title: 'Website launch', markdown: '- [ ] Fix pricing table on mobile\n- [ ] Design review' });
    const [fix, review] = store.childrenOf(page.id, null);
    expect(normalizeAgentText(ws, `- @${fix.id} — overdue\n- [[${review.id}]] tomorrow`)).toBe(`- ((${fix.id})) — overdue\n- ((${review.id})) tomorrow`);
    expect(normalizeAgentText(ws, `see @${page.id}`)).toBe('see [[Website launch]]');
    // real mentions, dates, unknown ids, emails and code are untouched
    const keep = '- ping @ada about @2026-10-27, mail me@example.com, @NotAnId1234 and `@' + fix.id + '`';
    expect(normalizeAgentText(ws, keep)).toBe(keep);
    // the tool path applies it
    const j = ws.createPage({ collectionId: c.id, title: 'Plan' });
    await runTool(ws, 'insert_markdown', { page: j.id, markdown: `- Plan\n  - @${fix.id} — overdue` });
    const plan = store.childrenOf(j.id, null)[0];
    expect(store.childrenOf(j.id, plan.id)[0].text).toBe(`((${fix.id})) — overdue`);
  });
});
