// Starting points for a new plugin (Settings → Plugins → New plugin). Each one is short, runs as it is,
// and shows one kind of thing a plugin can add. test/plugins.test.ts loads every one of them.

export interface Starter {
  id: string;
  name: string;
  icon: string;
  description: string;
  code: string;
}

export const STARTERS: Starter[] = [
  {
    id: 'command',
    name: 'A command',
    icon: 'ti-terminal-2',
    description: 'A command in the palette with a shortcut, and an entry in every line’s menu.',
    code: `class Plugin extends AppPlugin {
  onLoad() {
    // In the command palette, and on a key
    this.ui.addCommandPaletteCommand({
      label: 'Count this page’s words',
      icon: 'ti-abc',
      shortcut: 'Mod+Shift+U',
      onSelected: () => {
        const record = this.ui.getActivePanel().getActiveRecord();
        if (!record) return this.ui.addToaster({ title: 'Open a page first' });
        const words = record.getAsMarkdown().split(/\\s+/).filter(Boolean).length;
        this.ui.addToaster({ title: words + ' words', message: record.getName() });
      },
    });

    // In the menu of every line (right-click a bullet)
    this.ui.addLineMenuItem({
      label: 'Shout',
      icon: 'ti-volume',
      onSelected: ({ lines }) => lines.forEach((line) => line.setText(line.text.toUpperCase())),
    });
  }
}
`,
  },
  {
    id: 'status',
    name: 'Status bar and settings',
    icon: 'ti-adjustments',
    description: 'A live count in the status bar, with settings Sage draws a form for.',
    code: `class Plugin extends AppPlugin {
  onLoad() {
    // Sage draws these in Settings → Plugins, and keeps the values
    this.settings.define([
      { key: 'query', type: 'text', label: 'Count lines matching', default: '@todo @overdue', description: 'Any query, as in search.' },
      { key: 'label', type: 'text', label: 'Label', default: 'overdue', scope: 'user' },
      { key: 'hideZero', type: 'toggle', label: 'Hide when there are none', default: true },
    ]);

    const item = this.ui.addStatusBarItem({ icon: 'ti-flame', tooltip: 'Click to see them', onClick: () => this.ui.openSearch(this.settings.get('query')) });
    const refresh = async () => {
      const found = await this.data.searchByQuery(this.settings.get('query'), 500);
      const n = found.lines.length;
      if (!n && this.settings.get('hideZero')) return item.hide();
      item.show();
      item.setLabel(n + ' ' + this.settings.get('label'));
    };
    this.events.on('change', refresh);
    this.settings.onChange(refresh);
    refresh();
  }
}
`,
  },
  {
    id: 'theme',
    name: 'A deck theme',
    icon: 'ti-palette',
    description: 'A theme for presentations: a few colours and a font.',
    code: `class Plugin extends AppPlugin {
  onLoad() {
    // Shows up under Deck options → Theme when a page is presented
    this.slides.registerTheme({
      id: 'sunset',
      name: 'Sunset',
      appearance: 'dark',
      vars: {
        '--dk-bg': '#2b1b2f',
        '--dk-fg': '#fff4e6',
        '--dk-dim': '#d9b8c4',
        '--dk-accent': '#ff8a5b',
        '--dk-line': '#4a2f4f',
        '--dk-code-bg': '#3a2440',
        '--dk-title-weight': '700',
      },
      // anything the variables can't say
      css: \`.deck[data-deck-theme="sunset"] .sl-title { letter-spacing: -0.03em; }\`,
    });
  }
}
`,
  },
  {
    id: 'agenda',
    name: 'An agenda slide',
    icon: 'ti-list-numbers',
    description: 'Reshapes every deck: adds a slide listing its sections after the title.',
    code: `class Plugin extends AppPlugin {
  onLoad() {
    // Called with the deck whenever the page changes; return a new deck, or nothing to leave it
    this.slides.shape((deck) => {
      const sections = deck.slides.filter((s) => s.level === 1 && s.title && (!s.part || s.part[0] === 1));
      if (sections.length < 3) return;
      const agenda = {
        id: 'agenda', blockId: null, layout: 'bullets', title: 'Agenda', level: 0, kicker: null,
        lines: sections.map((s, i) => ({ id: 'agenda-' + i, type: 'numbered', number: i + 1, text: s.title, step: 0, children: [] })),
        images: [], notes: [], steps: 0, part: null, hidden: 0,
      };
      const at = deck.slides[0] && deck.slides[0].layout === 'title' ? 1 : 0;
      return { ...deck, slides: [...deck.slides.slice(0, at), agenda, ...deck.slides.slice(at)] };
    });
  }
}
`,
  },
  {
    id: 'code',
    name: 'A code block that draws',
    icon: 'ti-chart-bar',
    description: 'Turns a ```bars block of “label: number” lines into a chart, on the page and on slides.',
    code: `class Plugin extends AppPlugin {
  onLoad() {
    // \`\`\`bars
    // Mon: 3
    // Tue: 7
    // \`\`\`
    this.ui.registerCodeBlockRenderer('bars', (el, source) => {
      const rows = source.split('\\n').map((l) => l.split(':')).filter((p) => p.length === 2 && !isNaN(Number(p[1])));
      const max = Math.max(1, ...rows.map((p) => Number(p[1])));
      el.style.cssText = 'display:grid;grid-template-columns:auto 1fr auto;gap:0.3em 0.6em;align-items:center';
      for (const [label, value] of rows) {
        const name = document.createElement('span');
        name.textContent = label.trim();
        const bar = document.createElement('span');
        bar.style.cssText = 'height:0.7em;border-radius:0.2em;background:var(--accent);width:' + (Number(value) / max) * 100 + '%';
        const n = document.createElement('span');
        n.textContent = value.trim();
        el.append(name, bar, n);
      }
    });
  }
}
`,
  },
];
