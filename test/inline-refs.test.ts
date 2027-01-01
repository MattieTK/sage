import { describe, it, expect } from 'vitest';
import { extractRefs, parseInline, type Inline, type Refs } from '../shared/inline';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { seedWorkspace, SEED_SETS } from '../shared/seed';
import type { Member, SeedSet } from '../shared/types';
import { logseqGraphFiles } from './fixtures/logseq-graph';
import { obsidianVaultFiles } from './fixtures/obsidian-vault';
import { thymerExportFiles } from './fixtures/thymer-export';

// extractRefs skips the parser for text with nothing that could start a reference. This is what it returned
// before that: the whole parse, every time.
function fullParse(text: string): Refs {
  const r: Refs = { pages: [], blocks: [], tags: [], dates: [], times: [], mentions: [], links: [], macros: [] };
  const walk = (nodes: Inline[]) => {
    for (const n of nodes) {
      if (n.t === 'page') r.pages.push(n.title);
      else if (n.t === 'ref') r.blocks.push(n.id);
      else if (n.t === 'tag') r.tags.push(n.v);
      else if (n.t === 'date') {
        r.dates.push(n.v);
        if (n.time) r.times.push(n.time);
      } else if (n.t === 'mention') r.mentions.push(n.v);
      else if (n.t === 'link') r.links.push(n.href);
      else if (n.t === 'macro') {
        r.macros.push({ name: n.name, arg: n.arg });
        if (n.name === 'embed') walk(parseInline(n.arg));
      } else if ('c' in n) walk(n.c);
    }
  };
  walk(parseInline(text));
  return r;
}

const members: Member[] = [{ id: 'u1', name: 'Ada Lovelace', handle: 'ada', role: 'owner' }];

function seedTexts(): string[] {
  const out: string[] = [];
  for (const set of Object.keys(SEED_SETS) as SeedSet[]) {
    const store = new Store();
    seedWorkspace(new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => members), set);
    for (const b of store.blocks.values()) out.push(b.text ?? '');
    for (const p of store.pages.values()) out.push(p.title ?? '');
  }
  return out;
}

function fixtureTexts(): string[] {
  const out: string[] = [];
  for (const files of [logseqGraphFiles(), obsidianVaultFiles(), thymerExportFiles()]) {
    for (const data of Object.values(files)) {
      if (typeof data !== 'string') continue;
      out.push(data, ...data.split('\n'));
      // the importers read JSON exports: their string values are the texts that end up on lines
      try {
        JSON.parse(data, (_k, v) => (typeof v === 'string' && out.push(v), v));
      } catch {
        // not JSON
      }
    }
  }
  return out;
}

const tricky = [
  '', ' ', 'plain words only', 'a line\nwith a break', '日本語のテキスト 🙂', 'tabs\tand  spaces',
  // each syntax
  '[[Page]]', '[[Page|alias]]', '[[nested [[inner]] page]]', '((abcd1234))', '((abc))', '#tag', '#[[multi word]]',
  '#123', '#a/b-c', 'x#notatag', '@2026-10-27', '@2026-10-27T15:30', '@ada', '@a', 'me@x.com', '[label](https://x.com)',
  '[label](relative/path)', 'https://x.com/a.', 'http://x.com', 'see https://x.com/a, then', 'HTTPS://X.COM', 'Http://x.com',
  '{{embed [[Page]]}}', '{{embed ((abcd1234))}}', '{{query @todo}}', '{{youtube https://y.example/v}}', '{{unclosed',
  // formatting around references, and none
  '**bold [[Page]]**', '*it #tag*', '~~struck @ada~~', '==marked https://x.com==', '**bold** *it* ~~s~~ ==m== _u_',
  '***both***', 'snake_case_name', '2 * 3 * 4', 'a == b', '~~', '**',
  // escapes and code spans
  '\\[[not a page]]', '\\#nottag', '\\@nobody', '\\*\\*', 'back\\\\slash', '`[[in code]]`', '`#tag` and #tag', '`unclosed [[x]]',
  '``', 'a `b` c',
  // things that look like references but have no trigger
  'www.example.com', 'example.com/path', 'mailto:me', 'ftp://x.example', 'http:/x', 'https:x', 'http//x', 'key:: value',
  'status:: done', '::', ']] stray', ')) stray', '}} stray', '| pipe |', '<b>html</b>', '"quoted" \'single\'',
  // triggers that make nothing
  '[', '(', '{', '#', '@', '[ ]', '( )', '{ }', '# heading', '@ space', '[[', '((', '{{', '[]()', 'a[b]c', 'f(x)', 'o{k}',
];

// a fixed-seed generator, so a failure names the same strings every run
function fuzz(count: number): string[] {
  let s = 0x2f6e2b1;
  const next = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff), s);
  const parts = ['a', 'h', 't', 'p', 's', ':', '/', ' ', '*', '_', '~', '=', '`', '\\', '[', ']', '(', ')', '{', '}', '#', '@', '|', '.', '-', '1', '2026-10-27', 'http', 'https://', 'x.com', 'ab12', 'embed', '\n', 'é'];
  const out: string[] = [];
  for (let k = 0; k < count; k++) {
    let t = '';
    for (let j = 1 + (next() % 12); j > 0; j--) t += parts[next() % parts.length];
    out.push(t);
  }
  return out;
}

describe('extractRefs', () => {
  it('finds the same references as a full parse, for every text it might be given', () => {
    const texts = [...seedTexts(), ...fixtureTexts(), ...tricky, ...fuzz(20000)];
    const trigger = /[[({#@]|https?:\/\//;
    let skipped = 0;
    for (const t of texts) {
      if (!trigger.test(t)) skipped++;
      expect(extractRefs(t), JSON.stringify(t)).toEqual(fullParse(t));
    }
    // both paths are exercised
    expect(skipped).toBeGreaterThan(1000);
    expect(texts.length - skipped).toBeGreaterThan(1000);
  });

  it("doesn't parse text that can't hold a reference", () => {
    // the parser runs a regular expression or two at every character, so count those
    const test = RegExp.prototype.test;
    const exec = RegExp.prototype.exec;
    let calls = 0;
    RegExp.prototype.test = function (this: RegExp, s: string) {
      calls++;
      return test.call(this, s);
    };
    RegExp.prototype.exec = function (this: RegExp, s: string) {
      calls++;
      return exec.call(this, s);
    };
    try {
      extractRefs('Call the supplier about the delivery window and confirm the new prices for next quarter.');
    } finally {
      RegExp.prototype.test = test;
      RegExp.prototype.exec = exec;
    }
    // the check for a reference's first characters (RegExp test calls exec), not a couple per character (176)
    expect(calls).toBeLessThanOrEqual(2);
  });

  it('gives every caller its own result, which the store keeps per line', () => {
    const a = extractRefs('plain');
    a.pages.push('changed');
    expect(extractRefs('plain').pages).toEqual([]);
    expect(extractRefs('')).not.toBe(extractRefs(''));
  });
});

// parseInline jumps over plain text to the next character that can start markup. This is the parser before
// that, which tried every kind of markup at every character; the two must agree on every text.
function charByCharParse(src: string, base = 0): Inline[] {
  const URL_RE = /^https?:\/\/[^\s<>()\[\]]*[^\s<>()\[\].,;:!?'"]/;
  const DATE_RE = /^@(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}:\d{2}))?(?![\w-])/;
  const MENTION_RE = /^@([A-Za-z][\w.-]*[\w])(?![\w])|^@([A-Za-z])(?![\w])/;
  const TAG_RE = /^#([\p{L}\p{N}_][\p{L}\p{N}_/\-]*)/u;
  const findClose = (from: number, open: string, close: string) => {
    let depth = 1;
    for (let j = from; j < src.length - 1; j++) {
      if (src.startsWith(open, j)) {
        depth++;
        j++;
      } else if (src.startsWith(close, j)) {
        depth--;
        if (depth === 0) return j;
        j++;
      }
    }
    return -1;
  };
  const matchFormat = (i: number) => {
    const pairs: [string, 'bold' | 'italic' | 'strike' | 'mark'][] = [
      ['**', 'bold'],
      ['~~', 'strike'],
      ['==', 'mark'],
      ['*', 'italic'],
      ['_', 'italic'],
    ];
    for (const [d, t] of pairs) {
      if (!src.startsWith(d, i)) continue;
      const after = src[i + d.length];
      if (!after || /\s/.test(after)) continue;
      if (d === '_' && i > 0 && /\w/.test(src[i - 1])) continue;
      let j = i + d.length;
      while (true) {
        j = src.indexOf(d, j);
        if (j < 0) break;
        let slash = j;
        while (src[slash - 1] === '\\') slash--;
        if ((j - slash) % 2) {
          j++;
          continue;
        }
        if (d === '**' && src.startsWith('***', i) && src[j + 2] === '*' && j > i + 3) j++;
        if (d === '*' && src[j + 1] === '*') {
          j += 2;
          continue;
        }
        if (!/\s/.test(src[j - 1]) && j > i + d.length) {
          if (d === '_' && /\w/.test(src[j + 1] ?? '')) {
            j++;
            continue;
          }
          return { t, inner: src.slice(i + d.length, j), end: j + d.length, start: i + d.length };
        }
        j += d.length;
      }
    }
    return null;
  };
  const out: Inline[] = [];
  let buf = '';
  let bufStart = 0;
  const flush = () => {
    if (buf) out.push({ t: 'text', v: buf, o: base + bufStart });
    buf = '';
  };
  const addChar = (c: string, at: number) => {
    if (!buf) bufStart = at;
    buf += c;
  };
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const rest = src.slice(i);
    const prev = i > 0 ? src[i - 1] : ' ';
    const boundary = /[\s([{"'>]/.test(prev) || i === 0;
    if (ch === '\\' && i + 1 < src.length && /[*_~=`\[\]()#@{}\\]/.test(src[i + 1])) {
      flush();
      addChar(src[i + 1], i + 1);
      i += 2;
      continue;
    }
    if (ch === '`') {
      const end = src.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        out.push({ t: 'code', v: src.slice(i + 1, end), o: base + i + 1 });
        i = end + 1;
        continue;
      }
    }
    if (rest.startsWith('{{')) {
      const end = src.indexOf('}}', i + 2);
      if (end > 0) {
        const body = src.slice(i + 2, end).trim();
        const sp = body.search(/\s/);
        const name = (sp < 0 ? body : body.slice(0, sp)).toLowerCase();
        const arg = sp < 0 ? '' : body.slice(sp + 1).trim();
        flush();
        out.push({ t: 'macro', name, arg, o: base + i, n: end + 2 - i });
        i = end + 2;
        continue;
      }
    }
    if (rest.startsWith('[[')) {
      const end = findClose(i + 2, '[[', ']]');
      if (end > 0) {
        const inner = src.slice(i + 2, end);
        const bar = inner.indexOf('|');
        flush();
        if (bar >= 0) out.push({ t: 'page', title: inner.slice(0, bar).trim(), alias: inner.slice(bar + 1).trim(), o: base + i, n: end + 2 - i });
        else out.push({ t: 'page', title: inner.trim(), o: base + i, n: end + 2 - i });
        i = end + 2;
        continue;
      }
    }
    if (rest.startsWith('((')) {
      const m = /^\(\(([A-Za-z0-9_-]{4,})\)\)/.exec(rest);
      if (m) {
        flush();
        out.push({ t: 'ref', id: m[1], o: base + i, n: m[0].length });
        i += m[0].length;
        continue;
      }
    }
    if (ch === '[') {
      const m = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+|[^\s)]+)\)/.exec(rest);
      if (m) {
        flush();
        out.push({ t: 'link', label: m[1], href: m[2], o: base + i, n: m[0].length });
        i += m[0].length;
        continue;
      }
    }
    if (ch === '#' && boundary) {
      if (rest.startsWith('#[[')) {
        const end = src.indexOf(']]', i + 3);
        if (end > 0) {
          flush();
          out.push({ t: 'tag', v: src.slice(i + 3, end), o: base + i, n: end + 2 - i });
          i = end + 2;
          continue;
        }
      }
      const m = TAG_RE.exec(rest);
      if (m && !/^\d+$/.test(m[1])) {
        flush();
        out.push({ t: 'tag', v: m[1], o: base + i, n: m[0].length });
        i += m[0].length;
        continue;
      }
    }
    if (ch === '@' && boundary) {
      const d = DATE_RE.exec(rest);
      if (d) {
        flush();
        out.push({ t: 'date', v: d[1], time: d[2], o: base + i, n: d[0].length });
        i += d[0].length;
        continue;
      }
      const m = MENTION_RE.exec(rest);
      if (m) {
        flush();
        out.push({ t: 'mention', v: m[1] ?? m[2], o: base + i, n: m[0].length });
        i += m[0].length;
        continue;
      }
    }
    if (ch === 'h' && boundary && (rest.startsWith('http://') || rest.startsWith('https://'))) {
      const m = URL_RE.exec(rest);
      if (m) {
        flush();
        out.push({ t: 'link', href: m[0], label: m[0], o: base + i, n: m[0].length });
        i += m[0].length;
        continue;
      }
    }
    const fmt = matchFormat(i);
    if (fmt) {
      flush();
      out.push({ t: fmt.t, c: charByCharParse(fmt.inner, base + fmt.start) });
      i = fmt.end;
      continue;
    }
    addChar(ch, i);
    i++;
  }
  flush();
  return out;
}

const markupTricky = [
  // formatting next to words, spaces and each other
  '**bold**', '**not bold **', '** not bold**', '*it*', 'a*b*c', '_it_', 'a_b_c', 'snake_case _it_', '__dunder__', '_a_b',
  '~~s~~', '~s~', '==m==', 'a=b', '=', '***both***', '***b** i*', '**b *i* b**', '*i **b** i*', '**a**b**c**', '\\**not\\**',
  '*a\\*b*', '*a\\\\*b*', '`a*b*c`', '**`code`**', '==**x**==', '~~==x==~~', '**[[Page]]** and _#tag_',
  // web addresses inside words and after punctuation
  'xhttps://x.com', '(https://x.com)', '"https://x.com"', '>https://x.com', 'hhttps://x.com', 'httphttps://x.com', 'h', 'ht',
  'path/to/https://x.com', 'https://x.com/a_b_c*d*', 'see:https://x.com', '[https://x.com]',
  // tags and mentions inside words
  'a#b', 'a@b', '(#tag)', '[#tag]', '{@ada}', "'@ada'", '"#tag"', '@ada.', '@ada-lovelace', '#tag/sub-tag.',
  // long runs of plain text either side of markup
  'word '.repeat(50) + '**bold**' + ' word'.repeat(50), 'x'.repeat(500), '*'.repeat(40), '_'.repeat(41), 'a_'.repeat(30),
];

// a fixed-seed generator heavy in markup characters, so a failure names the same strings every run
function markupFuzz(count: number): string[] {
  let s = 0x1d2c3b4;
  const next = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff), s);
  const parts = ['a', 'b', 'x_y', ' ', '\n', 'h', 'http', 'http://x.io/p', 'https://', '[[', ']]', '((abcd))', '((', '))', '[', ']', '(', ')',
    '{{', '}}', 'embed ', '#', '#tag', '#[[x y]]', '@', '@2026-12-01', '@ada', '*', '**', '***', '~~', '~', '==', '=', '_', '`', '\\',
    '\\*', '|', '.', '"', "'", '>', 'é', '日本', '🙂'];
  const out: string[] = [];
  for (let k = 0; k < count; k++) {
    let t = '';
    for (let j = 1 + (next() % 14); j > 0; j--) t += parts[next() % parts.length];
    out.push(t);
  }
  return out;
}

describe('parseInline', () => {
  it('reads every text the same as trying every kind of markup at every character', () => {
    const texts = [...seedTexts(), ...fixtureTexts(), ...tricky, ...markupTricky, ...fuzz(20000)];
    for (const t of texts) {
      expect(parseInline(t), JSON.stringify(t)).toEqual(charByCharParse(t));
      // offsets into the block's text, as for a line's parts
      expect(parseInline(t, 17), JSON.stringify(t)).toEqual(charByCharParse(t, 17));
    }
    // the bulk check: compare as JSON, and only show the first few that differ
    const bad: string[] = [];
    for (const t of markupFuzz(300000)) {
      if (JSON.stringify(parseInline(t)) !== JSON.stringify(charByCharParse(t)) && bad.push(t) > 5) break;
    }
    expect(bad).toEqual([]);
  });

  it('only tries markup where a line has some', () => {
    // trying every kind of markup at every character ran a couple of regular expressions per character
    const test = RegExp.prototype.test;
    const exec = RegExp.prototype.exec;
    let calls = 0;
    RegExp.prototype.test = function (this: RegExp, s: string) {
      calls++;
      return test.call(this, s);
    };
    RegExp.prototype.exec = function (this: RegExp, s: string) {
      calls++;
      return exec.call(this, s);
    };
    try {
      parseInline('Call the supplier about [[Delivery window]] and confirm the new prices with @ada for next quarter.');
    } finally {
      RegExp.prototype.test = test;
      RegExp.prototype.exec = exec;
    }
    // a few per reference (11), not a couple per character (156)
    expect(calls).toBeLessThanOrEqual(20);
  });
});
