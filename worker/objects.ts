// This Worker's own Durable Objects. They are reached through `exports`, not `env` bindings: a binding names
// the Worker that defines the class (`script_name`), and a Worker Preview bound that way talks to production's
// objects, running production's code, on production's data. Through `exports`, every Preview gets objects of
// its own and runs its own code, while production keeps the namespaces it has (a namespace belongs to the
// exported class, not to a binding).
import { exports } from 'cloudflare:workers';

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import('./index');
      durableNamespaces: 'WorkspaceDO' | 'DirectoryDO' | 'BackgroundAgentDO';
    }
  }
}

/** the one directory of people, workspaces and tokens */
export const directory = () => exports.DirectoryDO.get(exports.DirectoryDO.idFromName('global'));

/** one workspace's replica and op log */
export const workspace = (id: string) => exports.WorkspaceDO.get(exports.WorkspaceDO.idFromName(id));

/** Shared jobs use workspace:page. Personal jobs use a server-generated instance ID. */
export const backgroundAgent = (name: string) => exports.BackgroundAgentDO.get(exports.BackgroundAgentDO.idFromName(name));
