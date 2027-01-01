import { ValleyCover } from '../ui/views/ValleyCover';

// The homepage's valley. Source installs don't come with the painting, and draw the built-in one (src/home/Valley.tsx).
const painting = import.meta.glob<string>('../home/valley.webp', { eager: true, query: '?url', import: 'default' })['../home/valley.webp'];

export function Landscape() {
  return (
    <div className="app-land" aria-hidden="true">
      {painting ? <div className="app-painting" style={{ backgroundImage: `url("${painting}")` }} /> : <ValleyCover />}
    </div>
  );
}
