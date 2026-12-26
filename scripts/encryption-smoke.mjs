// Run after cf deploy --dry-run. Only synthetic fixtures and a single-use local key.
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
const root = resolve('.cloudflare/output/v1/workers/default/bundle');
// Optionally seed and encrypt with a trusted earlier build, then reopen with the current one.
const previous = process.env.SAGE_PREVIOUS_BUNDLE || root;
const deployment = process.env.SAGE_DEPLOYMENT ?? 'public';
if (deployment !== 'private' && deployment !== 'public') throw Error('Choose a private or public deployment.');
const files = (dir) => readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.js'));
const key = randomBytes(32);
const entry = `
export { DirectoryDO, WorkspaceDO, BackgroundAgentDO } from "./index.js";
export default { async fetch(req,env) {
 const get=(ns,id)=>ns.get(ns.idFromName(id));
 const dir=get(env.DIR,'global');
 const owner={id:'u_1',name:'Synthetic user',role:'owner',handle:'tester'};
 const id='w_synthetic';
 const w=get(env.WS,id);
 const a=get(env.AG,id+':fakeagent');
 if (!env.DEPLOYMENT) {
   await dir.newWorkspace(owner.id,'Synthetic project',id);
   await w.init({id,name:'Synthetic project',owner,seed:'tutorial'});
   await w.capture({target:'new',title:'Migration sample',text:'My synthetic note'},owner);
   await w.putFile('fixture/sample.txt','text/plain',new TextEncoder().encode('test file').buffer);
   // The legacy fixture bypassed the upload route. Recount it as an existing workspace.
   await dir.filesDeleted(id);
   await a.status();
 } else {
   const info=await w.info();
   if (info.name!=='Synthetic project' || (await dir.workspaces(owner.id))[0].name!==info.name) throw Error('workspace mismatch');
   if ((await dir.fileQuota(owner.id)).used!==9) throw Error('attachment usage mismatch');
   const file=await w.getFile('fixture/sample.txt');
   if (new TextDecoder().decode(file.data)!=='test file') throw Error('file mismatch');
   const result=await w.runTool('get_page',{page:'Migration sample'},{id:'agent:u_1:remote',name:'Agent',isAgent:true},true);
   if(!result.ok||!JSON.stringify(result).includes('My synthetic note')) throw Error('remote tool mismatch');
   await a.encryptHistory();
   await a.status();
 }
 return Response.json({status:await w.encryptionStatus(),pages:(await w.info()).pages});
}};
`;
const opts = (encrypted, dir = root) =>
  convertV4MiniflareOptions({
    host: '0.0.0.0',
    port: 0,
    workers: [
      {
        name: 'test',
        modulesRoot: root,
        modules: [
          { type: 'ESModule', path: root + '/test.js', contents: entry },
          ...files(dir).map((f) => ({ type: 'ESModule', path: root + '/' + f, contents: readFileSync(dir + '/' + f) })),
        ],
        compatibilityDate: '2026-10-01',
        compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
        durableObjects: {
          DIR: { className: 'DirectoryDO', useSQLite: true },
          WS: { className: 'WorkspaceDO', useSQLite: true },
          AG: { className: 'BackgroundAgentDO', useSQLite: true },
        },
        bindings: encrypted
          ? { AI: {}, DEPLOYMENT: deployment, CONTENT_KEY_SHA256: createHash('sha256').update(key).digest('hex') }
          : { AI: {} },
        secretsStoreSecrets: encrypted ? { CONTENT_KEY: { store_id: 'local', secret_name: 'test' } } : {},
      },
    ],
  });
const mf = new Miniflare(opts(true));
try {
  await mf.ready;
  const store = await mf.getSecretsStoreSecretAPI('CONTENT_KEY', 'test');
  await store().create(key.toString('hex'));
  for (const phase of ['legacy', 'encrypted', 'restart', 'completed', 'reopened']) {
    if (phase === 'completed') await new Promise((r) => setTimeout(r, 5500));
    await mf.setOptions(opts(phase !== 'legacy', ['legacy', 'encrypted'].includes(phase) ? previous : root));
    const res = await mf.dispatchFetch('https://localhost/');
    if (!res.ok) throw Error('Smoke test failed during ' + phase + ': ' + (await res.text()).slice(0, 400));
    const result = await res.json();
    if (!result.pages || (['completed', 'reopened'].includes(phase) && result.status !== 'encrypted'))
      throw Error('Incomplete migration during ' + phase);
    console.log(phase, result.status, result.pages);
  }
} finally {
  await mf.dispose();
}
