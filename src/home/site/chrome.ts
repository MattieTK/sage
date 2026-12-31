// The header menus and the footer, as markup. The homepage (React) and the static pages show the same ones,
// and they need no script: a menu is a popover, so the browser handles opening, Escape and clicking away.
import { groups, repository } from './catalogue';

export const mark = `<svg aria-hidden="true" viewBox="0 0 36 42" fill="currentColor"><path d="M7 40Q16 17 28 7M13 27Q10 20 7 17M16 23Q25 19 29 20M20 17L17 9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M22 14Q21 4 34 1Q34 12 22 14M19 17Q11 15 14 3Q22 8 19 17M17 23Q23 13 35 18Q28 27 17 23M12 29Q1 26 2 14Q13 17 12 29M10 33Q17 24 28 28Q22 36 10 33"/></svg>`;
const chevron = '<svg aria-hidden="true" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5 6 7.5 9 4.5"/></svg>';
const bars = '<svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M3 6h14M3 10h14M3 14h14"/></svg>';

const links = (g: typeof groups[number], blurbs = true) => g.entries.map(e =>
  `<a href="/${g.path}/${e.slug}"><b>${e.name}</b>${blurbs ? `<span>${e.blurb}</span>` : ''}</a>`).join('');

export function menu(hosted: boolean) {
  return groups.map(g => `<div class="st-menu">
<button type="button" popovertarget="menu-${g.path}">${g.name}${chevron}</button>
<div popover id="menu-${g.path}" class="st-pop">${links(g)}<a class="st-all" href="/${g.path}">All ${g.name.toLowerCase()}</a></div>
</div>`).join('') + `<div class="st-menu st-small">
<button type="button" popovertarget="menu-all" aria-label="Menu">${bars}</button>
<div popover id="menu-all" class="st-pop st-every">${groups.map(g => `<section><h2><a href="/${g.path}">${g.name}</a></h2>${links(g, false)}</section>`).join('')}
<section><h2>Sage</h2><a href="/#product"><b>Live notebook</b></a>${hosted ? '<a href="/#hosting"><b>Hosting</b></a>' : ''}<a href="${repository}"><b>GitHub</b></a></section></div>
</div>`;
}

export function footer(hosted: boolean, top = '/') {
  const own: [string, string][] = [
    ['Try the live notebook', '/#product'],
    ...(hosted ? [['Hosted or your own', '/#hosting'] as [string, string]] : []),
    ['Questions', '/#faq'],
    ['Source on GitHub', repository],
    ['CLI on npm', 'https://www.npmjs.com/package/@mattietk/sage'],
    ...(hosted ? [['Terms of Service', '/terms'], ['Privacy Policy', '/privacy']] as [string, string][] : []),
  ];
  return `<nav class="st-columns" aria-label="All pages">${groups.map(g =>
    `<section><h2><a href="/${g.path}">${g.name}</a></h2>${g.entries.map(e => `<a href="/${g.path}/${e.slug}">${e.name}</a>`).join('')}</section>`).join('')}
<section><h2>Sage</h2>${own.map(([name, href]) => `<a href="${href}">${name}</a>`).join('')}</section></nav>
<div class="st-sign"><a class="st-word" href="${top}" aria-label="Sage, back to top">${mark}<span>Sage</span></a>
<p>Open source under the MIT licence.</p></div>`;
}
