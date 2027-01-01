// Reads a line the way Sage does, with one difference: the app picks a day from a menu after `@`, while
// the homepage understands `@friday` as it's typed.
import { parseDate } from '../../shared/dates';
import { parseInline, type Inline } from '../../shared/inline';

const TASK = /^\s*(?:[-*]\s+)?\[[ x]?\](?:\s+|$)/i;
const WORDS = /@([a-z]+(?: [a-z0-9:]+){0,2})/gi;
const pad = (n: number) => String(n).padStart(2, '0');

/** `@next tuesday for the` is a day followed by two ordinary words: the longest run that names one day wins */
function dates(text: string, now: Date) {
  return text.replace(WORDS, (all, run: string) => {
    const words = run.split(' ');
    for (let n = words.length; n; n--) {
      const range = parseDate(words.slice(0, n).join(' '), now);
      if (!range || range.from !== range.to) continue;
      const time = range.time ? `T${pad(Math.floor(range.time.from / 60))}:${pad(range.time.from % 60)}` : '';
      return ['@' + range.from + time, ...words.slice(n)].join(' ');
    }
    return all;
  });
}

export interface Line {
  task: boolean;
  nodes: Inline[];
  date?: string;
  page?: string;
  tag?: string;
  /** the line as Sage stores it, or empty when there's nothing to keep */
  markdown: string;
}

export function readLine(source: string, now = new Date()): Line {
  const task = TASK.test(source);
  const text = dates(source.replace(TASK, '').trim(), now);
  const nodes = parseInline(text);
  const find = <T extends Inline['t']>(t: T) => nodes.find((n): n is Extract<Inline, { t: T }> => n.t === t);
  return {
    task, nodes, date: find('date')?.v, page: find('page')?.title, tag: find('tag')?.v,
    markdown: text && (task ? '- [ ] ' : '- ') + text,
  };
}

export type Part = 'task' | 'date' | 'page' | 'tag';

/** Add the part to the line if it's missing, or take it out. */
export function toggle(source: string, part: Part, now = new Date()): string {
  const line = readLine(source, now);
  const tidy = (s: string) => s.replace(/ {2,}/g, ' ').trim();
  if (part === 'task') return line.task ? source.replace(TASK, '') : '[] ' + source.trimStart();
  if (part === 'page') return line.page ? source.replace(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/, '$1')
    : /\bworkshop\b/i.test(source) ? source.replace(/\bworkshop\b/i, '[[Workshop]]') : tidy(source + ' for the [[Workshop]]');
  if (part === 'tag') return line.tag ? tidy(source.replace(/#(?:\[\[[^\]]+\]\]|[\p{L}\p{N}_][\p{L}\p{N}_/-]*)/u, '')) : tidy(source + ' #planning');
  if (!line.date) return tidy(source + ' @friday');
  let gone = false;
  return tidy(source.replace(/@\d{4}-\d\d-\d\d(?:T[\d:]+)?/, () => { gone = true; return ''; })
    .replace(WORDS, all => {
      const left = dates(all, now);
      if (gone || left === all) return all;
      gone = true;
      return left.replace(/^@\S+ ?/, '');
    }));
}
