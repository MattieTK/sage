import { ValleyCover } from '../ui/views/ValleyCover';

// The hosted site can supply its own landscape. Source installs use the built-in artwork.
const landscape = import.meta.glob<string>('./valley.webp', { eager: true, query: '?url', import: 'default' })['./valley.webp'];

export function Valley() {
  return <div className="hm-valley" aria-hidden="true" style={landscape ? { backgroundImage: `url("${landscape}")` } : undefined}>
    {!landscape && <ValleyCover />}
  </div>;
}
