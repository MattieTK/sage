// A synthetic Logseq graph (file-based): the folder layout, config.edn keys, file name formats and
// Markdown Logseq writes (tab-indented bullets, key:: value properties, id:: block uuids, markers,
// SCHEDULED/DEADLINE, LOGBOOK clocks). Every name and line of content is invented.

export const UUIDS = {
  venue: '6720a1b2-0000-4000-8000-00000000a001',
  quote: '6720a1b2-0000-4000-8000-00000000a002',
};

const t = (s: string) => s.replace(/^\n/, '');

export function logseqGraphFiles(): Record<string, string | Uint8Array> {
  return {
    'garden/logseq/config.edn': t(`
{:meta/version 1
 ;; :journal/page-title-format "yyyy-MM-dd"
 :journal/page-title-format "MMM do, yyyy"
 :journal/file-name-format "yyyy_MM_dd"
 :file/name-format :triple-lowbar
 :preferred-format "Markdown"}
`),
    'garden/logseq/custom.css': '.page { color: teal; }',
    'garden/logseq/bak/pages/Website.md': '- an old backup copy',
    'garden/pages/Website.md': t(`
type:: [[Project]]
status:: active
budget:: 12000
tags:: work, launch
alias:: Site, Homepage

- The relaunch of [[Acme]]'s site, due [[Nov 14th, 2026]]
  owner:: [[Ada]]
- ## Tasks
\t- TODO [#A] Book the venue
\t  id:: ${UUIDS.venue}
\t  DEADLINE: <2026-11-02 Mon>
\t- DOING Write the copy
\t  :LOGBOOK:
\t  CLOCK: [2026-10-27 Tue 09:00:00]--[2026-10-27 Tue 10:30:00] =>  01:30:00
\t  CLOCK: [2026-10-28 Wed 14:00:00]
\t  :END:
\t- DONE Pick a palette
\t  :LOGBOOK:
\t  CLOCK: [2026-10-26 Mon 11:00:00]--[2026-10-26 Mon 11:45:00] =>  00:45:00
\t  :END:
\t- LATER Send the brief
\t  SCHEDULED: <2026-10-30 Fri>
\t- NOW [#B] Review mockups
\t- WAITING Sign-off from legal
\t- CANCELED Print flyers
\t- [[Website/Copy]] has the draft text
- #+BEGIN_QUOTE
  Good design is as little design as possible.
  #+END_QUOTE
  id:: ${UUIDS.quote}
- Notes
  collapsed:: true
\t- First idea
\t- Second idea
- \`\`\`js
  const x = "- not a bullet";
  \`\`\`
- ![diagram.png](../assets/diagram_1698.png){:height 200, :width 300}
- Brief: [brief.pdf](../assets/brief.pdf) and ^^key^^ points
- {{query (and (task TODO DOING) [[Website]])}}
- {{query (between -7d today)}}
- {{youtube https://youtu.be/abc123}}
- Email ada@example.com or @ada, #[[big ideas]] and #c++
`),
    'garden/pages/Website___Copy.md': t(`
- Draft headline
\t- Refers to ((${UUIDS.venue}))
\t- {{embed ((${UUIDS.quote}))}}
`),
    'garden/pages/Ada.md': t(`
role:: Designer

- Works on [[Site]] and [[Homepage]]
`),
    'garden/pages/Project.md': '- What a project is\n',
    'garden/pages/Notes about this graph.md': t(`
# Notes about this graph

Written outside Logseq, without bullets.

* a plain list item
* another
`),
    'garden/journals/2026_10_28.md': t(`
- Met with [[Ada]] about the [[Website]]
- TODO Follow up on [[Oct 27th, 2026]]
`),
    'garden/journals/2026_10_29.md': '- Today #launch\n',
    'garden/assets/diagram_1698.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
    'garden/assets/brief.pdf': new Uint8Array([0x25, 0x50, 0x44, 0x46, 9]),
    'garden/whiteboards/plan.edn': '{}',
    'garden/pages/Old.org': '* An org page',
    'garden/.DS_Store': 'x',
  };
}

export const logseqGraphEntries = () => Object.entries(logseqGraphFiles()).map(([path, data]) => ({ path, data }));
