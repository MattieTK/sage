// Destructive actions ask for a second confirmation: typing a name (a handle, a workspace's name). The
// browser and the Worker check it the same way, so a name typed on a phone, whose keyboard curls quotes,
// still matches.

/** a typed confirmation matches a name, however the keyboard wrote its quotes, spaces and capitals */
export function sameName(typed: string, name: string): boolean {
  const norm = (v: string) => v.normalize('NFKC').replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();
  return norm(typed) === norm(name);
}
