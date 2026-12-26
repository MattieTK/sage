// A table: a ```csv / ```tsv / ```table block, lines typed as | cells |, or the pages a live query found
// on a slide. Cells are read as a line of text is (bold, links, tags, dates), and columns of numbers are set
// to the right with figures of equal width, so they can be compared down the column.
import type { Table } from '../../../shared/rich';
import { InlineText } from '../outliner/Inline';
import { cx } from '../util';

export function DataTable({ table, className }: { table: Table; className?: string }) {
  const cell = (text: string) => (text ? <InlineText text={text} /> : null);
  return (
    <div className={cx('rich-table', className)}>
      <table>
        {table.head && (
          <thead>
            <tr>
              {table.head.map((h, i) => (
                <th key={i} scope="col" className={table.numeric[i] ? 'num' : undefined}>
                  {cell(h)}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {table.rows.map((r, j) => (
            <tr key={j}>
              {r.map((c, i) => (
                <td key={i} className={table.numeric[i] ? 'num' : undefined}>
                  {cell(c)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {table.note && <div className="rich-table-note">{table.note}</div>}
    </div>
  );
}
