// Pictures for the static pages, drawn from the same line syntax Sage stores. They're markup and CSS only.
import { parseInline, type Inline } from '../../../shared/inline';

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// A fixed day keeps the output the same from one build to the next.
const day = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

function inline(nodes: Inline[]): string {
  return nodes.map(n => {
    switch (n.t) {
      case 'text': return esc(n.v);
      case 'bold': return `<strong>${inline(n.c)}</strong>`;
      case 'italic': return `<em>${inline(n.c)}</em>`;
      case 'strike': return `<s>${inline(n.c)}</s>`;
      case 'mark': return `<mark>${inline(n.c)}</mark>`;
      case 'code': return `<code>${esc(n.v)}</code>`;
      case 'page': return `<span class="fg-link">${esc(n.alias ?? n.title)}</span>`;
      case 'tag': return `<span class="fg-tag">#${esc(n.v)}</span>`;
      case 'date': return `<span class="fg-date">${day(n.v)}${n.time ? ' ' + n.time : ''}</span>`;
      case 'mention': return `<span class="fg-link">@${esc(n.v)}</span>`;
      case 'link': return `<span class="fg-link">${esc(n.label)}</span>`;
      case 'macro': return `<code>${esc(`{{${n.name} ${n.arg}}}`)}</code>`;
      default: return '';
    }
  }).join('');
}
const flags: Record<string, [string, string]> = {
  ' ': ['', 'To do'], x: ['done', 'Done'], '>': ['doing', 'In progress'], '!': ['important', 'Important'], '|': ['waiting', 'Waiting'],
};

/** Lines as Sage writes them: two spaces nest, `[ ]` is a task, `# ` a heading, `^` marks the line someone's on. */
export function outline(source: string) {
  const lines = source.replace(/^\n|\s+$/g, '').split('\n');
  return `<div class="fg-lines">${lines.map(raw => {
    const depth = /^ */.exec(raw)![0].length / 2;
    let text = raw.trim();
    const by = / \^(\w+)$/.exec(text)?.[1];
    if (by) text = text.slice(0, -by.length - 2);
    const style = depth ? ` style="--d:${depth}"` : '';
    const who = by ? `<span class="fg-who">${esc(by)}</span>` : '';
    const heading = /^# (.+)/.exec(text);
    if (heading) return `<div class="fg-line fg-heading"${style}>${inline(parseInline(heading[1]))}${who}</div>`;
    const task = /^\[(.)\] (.+)/.exec(text);
    if (task) {
      const [name, label] = flags[task[1]] ?? flags[' '];
      return `<div class="fg-line fg-task ${name}"${style}><i role="img" aria-label="${label}"></i><span>${inline(parseInline(task[2]))}</span>${who}</div>`;
    }
    return `<div class="fg-line"${style}><i></i><span>${inline(parseInline(text))}</span>${who}</div>`;
  }).join('')}</div>`;
}

export const page = (crumb: string, title: string, body: string, extra = '') =>
  `<div class="fg-page"><div class="fg-crumb">${esc(crumb)}</div><div class="fg-title">${esc(title)}${extra}</div>${body}</div>`;

export const pill = (text: string, tone = 'blue') => ` <span class="fg-pill ${tone}">${esc(text)}</span>`;

export const board = (columns: [string, string, [string, string][]][]) =>
  `<div class="fg-board">${columns.map(([name, tone, cards]) => `<div><div class="fg-pill ${tone}">${esc(name)}</div>${cards.map(([title, detail]) =>
    `<div class="fg-card"><b>${esc(title)}</b><span>${esc(detail)}</span></div>`).join('')}</div>`).join('')}</div>`;

/** An agent's note beside a line, with the words it would change. */
export const suggestion = (by: string, text: string, from: string, to: string) =>
  `<div class="fg-note"><div class="fg-by"><i></i>${esc(by)}<small>Suggestion</small></div><p>${esc(text)}</p><p><del>${esc(from)}</del> <ins>${esc(to)}</ins></p></div>`;

export const answer = (question: string, by: string, body: string) =>
  `<div class="fg-chat"><p class="fg-ask">${esc(question)}</p><div class="fg-note"><div class="fg-by"><i></i>${esc(by)}</div>${body}</div></div>`;

export const terminal = (...lines: string[]) =>
  `<pre class="fg-terminal" tabindex="0"><code>${lines.map(l => /^#/.test(l) ? `<span>${esc(l)}</span>` : /^> /.test(l) ? `<span class="out">${esc(l.slice(2))}</span>` : esc(l)).join('\n')}</code></pre>`;

export const table = (head: string[], rows: string[][]) =>
  `<div class="dc-table" tabindex="0" role="group" aria-label="${esc(head.filter(Boolean).join(' and '))}"><table><thead><tr>${head.map(h => h ? `<th scope="col">${h}</th>` : '<td></td>').join('')}</tr></thead><tbody>${rows.map(([first, ...rest]) =>
    `<tr><th scope="row">${first}</th>${rest.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
