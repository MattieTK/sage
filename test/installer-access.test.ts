import { expect, it, vi } from 'vitest';

const cli = (name: string) => import('../cli/' + name + '.mjs');
const { inspectAccess, ensureAccess } = await cli('access');
const host = 'notes.example.org';
const email = 'owner@example.org';
const teamDomain = 'notes.cloudflareaccess.com';
const api = host + '/api/v1';

function fixture() {
  const apps: Array<Record<string, any>> = [];
  const record = {};
  const saved: Record<string, any>[] = [];
  const persist = () => saved.push(structuredClone(record));
  const cf = {
    query(...args: string[]) {
      expect(args.join(' ')).toBe('zero-trust organization get');
      return { auth_domain: teamDomain };
    },
    list(...args: string[]) {
      expect(args.join(' ')).toBe('zero-trust access applications list');
      return structuredClone(apps);
    },
    queryBody: vi.fn((args: string[], body: Record<string, any>) => {
      expect(args.join(' ')).toBe('zero-trust access applications create');
      const domain = body.domain;
      const app = {
        ...body, id: 'app-' + apps.length, aud: (apps.length ? 'b' : 'a').repeat(64),
        self_hosted_domains: [domain], destinations: [{ type: 'public', uri: domain }],
        policies: body.policies.map((p: object) => ({ ...p, reusable: false, exclude: [], require: [] })),
      };
      apps.push(app);
      return app;
    }),
  };
  const inspect = () => inspectAccess(cf, host, email, record);
  const ensure = () => ensureAccess(cf, host, email, record, persist);
  return { apps, cf, record, saved, ensure, inspect };
}

it('creates private owner access first, then exempts only the API path, with no writes on subsequent checks', async () => {
  const { apps, cf, saved, inspect, ensure } = fixture();
  expect(inspect()).toEqual({ teamDomain, create: [host, api], access: undefined });
  expect(cf.queryBody).not.toHaveBeenCalled();
  const access = await ensure();
  expect(access).toEqual({ teamDomain, aud: 'a'.repeat(64) });
  expect(apps).toMatchObject([
    { domain: host, type: 'self_hosted', policies: [{ decision: 'allow', include: [{ email: { email } }] }] },
    { domain: api, type: 'self_hosted', policies: [{ decision: 'bypass', include: [{ everyone: {} }] }] },
  ]);
  expect(saved.map(s => s.pending)).toEqual(['owner', undefined, 'api', undefined]);
  expect(inspect()).toEqual({ teamDomain, create: [], access });
  expect(await ensure()).toEqual(access);
  expect(cf.queryBody).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(saved)).not.toContain(email);
});

it.each([1, 2])('resumes an interrupted Access create at request %i without duplicating applications', async step => {
  const { cf, apps, ensure, record, saved } = fixture();
  const create = cf.queryBody.getMockImplementation()!;
  cf.queryBody.mockImplementation((...args) => {
    const app = create(...args);
    if (apps.length === step) throw new Error('lost response');
    return app;
  });
  await expect(ensure()).rejects.toThrow('lost response');
  expect(record).toEqual(saved.at(-1));
  const original = apps.at(-1)!.name;
  apps.at(-1)!.name = 'different application';
  await expect(ensure()).rejects.toThrow('existing Access');
  apps.at(-1)!.name = original;
  await ensure();
  expect(apps).toHaveLength(2);
  expect(cf.queryBody).toHaveBeenCalledTimes(2);
});

it.each([
  { domain: host },
  { domain: '*.example.org/api' },
  { domain: host + '/private' },
  { domain: 'other.example.org', destinations: [{ uri: api }] },
  { domain: 'other.example.org', self_hosted_domains: [host] },
])('stops before creating anything if a hostname overlaps %j', async app => {
  const { apps, cf, ensure } = fixture();
  apps.push(app);
  await expect(ensure()).rejects.toThrow('existing Access');
  expect(cf.queryBody).not.toHaveBeenCalled();
});

it('refuses to open the API when the created owner application grants wider access', async () => {
  const { cf, apps, ensure } = fixture();
  const create = cf.queryBody.getMockImplementation()!;
  cf.queryBody.mockImplementationOnce((...args) => {
    const app = create(...args);
    app.policies[0].include.push({ everyone: {} });
    return app;
  });
  await expect(ensure()).rejects.toThrow('policy changed');
  expect(apps).toHaveLength(1);
});

it('rejects changed policy, destinations, audience or missing app without trying to repair them', async () => {
  const { cf, apps, ensure, inspect } = fixture();
  await ensure();
  const mutate = (fn: () => void) => {
    const clean = structuredClone(apps);
    fn();
    expect(inspect).toThrow(/Access/);
    apps.splice(0, apps.length, ...clean);
  };
  mutate(() => apps[0].policies[0].include[0].email.email = 'other@example.org');
  mutate(() => apps[0].policies.push({ decision: 'allow', include: [{ everyone: {} }] }));
  mutate(() => apps[1].policies[0].decision = 'allow');
  mutate(() => apps[1].destinations.push({ uri: host }));
  mutate(() => apps[0].destinations[0].overrides = [{ path: '*' }]);
  mutate(() => apps[1].aud = 'e'.repeat(64));
  apps.pop();
  await expect(ensure()).rejects.toThrow('Missing Access');
  expect(cf.queryBody).toHaveBeenCalledTimes(2);
});

it('rejects broad or missing owners before any provisioning', async () => {
  const { cf, record } = fixture();
  for (const owner of ['*', '*@example.org', 'a@example.org,b@example.org', '', undefined]) {
    await expect(ensureAccess(cf, host, owner, record, vi.fn())).rejects.toThrow('owner email');
  }
  expect(cf.queryBody).not.toHaveBeenCalled();
});
