import type { Field, Page } from '../../shared/types';
import { matchingProps, resultFields } from '../../shared/pagesearch';
import { app } from '../client/app';
import { PropValue } from './Properties';
import { cx } from './util';
import { pageTitle, pageIcon, aside } from './actions';

/** how many properties a result shows, the ones that explain the match included */
const MAX_PROPS = 4;

/**
 * A page among search results: its title, then why it matched (the properties the words were found in, as
 * "Label: value"), then its key properties as the chips a board card shows. `named` gives, per collection,
 * the properties the query filters on, which come first among the chips.
 */
export function SearchPageRow({ page: listed, words, named }: { page: Page; words: string[]; named: Map<string, Field[]> }) {
  // The list of results is ranked once and then holds still, but the pages in it go on changing: draw the
  // page as the store has it now, not as it was when the query ran.
  const page = app.store.page(listed.id) ?? listed;
  const c = app.store.collection(page.collectionId);
  const why = matchingProps(page, words, app.store, app.members()).slice(0, MAX_PROPS);
  const fields = resultFields(page, c, named.get(page.collectionId) ?? [], why.map((m) => m.field), MAX_PROPS - why.length);
  const props = why.length + fields.length > 0;
  return (
    <div className={cx('nav-item search-page', props && 'has-props', !!page.archivedAt && 'archived')} onClick={(e) => app.openPage(page.id, { aside: aside(e) })}>
      <i aria-hidden="true" className={'ti ' + pageIcon(page)} /> <span className="label">{pageTitle(page)}</span>
      {props && (
        <span className="search-props">
          {why.map((m) => (
            <span key={m.field.id} className="search-prop">
              <span className="k">{m.field.label}:</span> {m.values.join(', ')}
            </span>
          ))}
          {fields.map((f) => (
            <span key={f.id} className="search-prop" title={f.label}>
              {/* a chip says what it is (a status, a person, a date); a bare number needs its label */}
              {(f.type === 'number' || f.type === 'formula') && <span className="k">{f.label}:</span>}
              <PropValue field={f} page={page} compact />
            </span>
          ))}
        </span>
      )}
      <span className="count">{c?.name}</span>
    </div>
  );
}
