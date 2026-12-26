// A synthetic Obsidian vault: the .obsidian settings the importer reads, folders, frontmatter,
// wikilinks, embeds, callouts, block ids and the Tasks plugin's markers. Every name and line of
// content is invented.

const t = (s: string) => s.replace(/^\n/, '');

export function obsidianVaultFiles(): Record<string, string | Uint8Array> {
  return {
    'Atlas/.obsidian/app.json': '{"attachmentFolderPath":"Attachments"}',
    'Atlas/.obsidian/daily-notes.json': '{"folder":"Daily","format":"YYYY-MM-DD"}',
    'Atlas/.obsidian/workspace.json': '{"main":{}}',
    'Atlas/.trash/Deleted.md': 'gone',
    'Atlas/Inbox.md': t(`
# Inbox

Things to sort. See [[Website]] and [[Website#Tasks|the tasks]].
Also [[Missing note]] and [[Website#^goal]].
`),
    'Atlas/Projects/Website.md': t(`
---
status: active
budget: 12000
due: 2026-11-14
done: false
tags: [work, launch]
aliases:
  - Site
owner: "[[Ada]]"
cssclasses: wide
---
# Website

The relaunch of the site. ^goal

## Tasks
- [ ] Book the venue 📅 2026-11-02
- [/] Write the copy
- [x] Pick a palette
- [-] Print flyers
- [ ] Parent task
    - [ ] Child task

## Notes
> [!warning] Budget
> Keep it under 12k.

> [!tip]
> Ask for two quotes.

> A plain quote
> over two lines.

| Item | Cost |
| --- | --- |
| Venue | 2000 |

\`\`\`js
const x = 1;
\`\`\`

%% a private note %%
Paragraph line one
line two, with ==highlight== and #tag/nested.

1. first
2. second

![[diagram.png]]
![[brief.pdf]]
Inline ![[diagram.png|300]] in text, and [a link](https://example.com).
Embedded: ![[Ada]]
`),
    'Atlas/Projects/Clients/Clients.md': '# Clients\n\nThe folder note.\n',
    'Atlas/Projects/Clients/Acme.md': 'Acme Corp, a client. Mentioned on [[2026-10-28]].\n',
    'Atlas/Projects/Archive/Old site.md': 'The old site. [Website](../Website.md)\n',
    'Atlas/People/Ada.md': t(`
---
role: Designer
---
Ada works on [[Site]].
`),
    'Atlas/Daily/2026-10-28.md': t(`
- Met [[Ada]] about [[Website]]
- [ ] Follow up
`),
    'Atlas/Daily/Daily template ideas.md': 'Not a day.\n',
    'Atlas/Attachments/diagram.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 4, 5, 6]),
    'Atlas/Attachments/brief.pdf': new Uint8Array([0x25, 0x50, 0x44, 0x46, 7]),
    'Atlas/Board.canvas': '{"nodes":[]}',
    'Atlas/Drawing.excalidraw.md': '---\nexcalidraw-plugin: parsed\n---\n# Drawing',
  };
}

export const obsidianVaultEntries = () => Object.entries(obsidianVaultFiles()).map(([path, data]) => ({ path, data }));
