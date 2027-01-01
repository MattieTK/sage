import { groups } from './site/catalogue';

const icon = (name: string) => <i aria-hidden="true" className={'ti ti-' + name} />;
const known: Record<typeof groups[2]['entries'][number]['slug'], [name: string, text: string]> = {
  logseq: ['Logseq', 'The same blocks, journal and references. Boards, sync and agents are part of the app.'],
  'roam-research': ['Roam Research', 'Daily notes and block references, in an open-source app you can host yourself.'],
  obsidian: ['Obsidian', 'Linked notes and properties, as an outline. Bring your vault and its attachments.'],
  notion: ['Notion', 'Boards and tables of pages. Your copy lives on your device, so it opens without a connection.'],
};

export function Arriving() {
  const compare = groups.find(g => g.path === 'compare')!;
  return <section className="hm-block hm-arriving" id="coming-from">
    <h2>Coming from <em>another app?</em></h2>
    <p>You’ll recognise a lot. These pages say what’s different, and when the other app is the better choice.</p>
    <div>{compare.entries.map(({ slug, name }) => <a key={slug} href={`/compare/${slug}`} aria-label={name}>
      <strong>{known[slug][0]}</strong><span>{known[slug][1]}</span><b>Compare {icon('arrow-right')}</b>
    </a>)}</div>
    <p>Sage imports Logseq graphs, Obsidian vaults and Thymer exports. <a className="hm-link" href="/guides/import-notes">See what carries over</a></p>
  </section>;
}
