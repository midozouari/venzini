import type { ReactNode } from 'react';

/** The look of a row that reacts to the mouse, with round ends. */
export const TABLE_ROW =
  'transition-[background-color] duration-150 ease-vz hover:bg-navy-tint [&>td:first-child]:rounded-l-control [&>td:last-child]:rounded-r-control';

/** One column: its title and its width. The column without a title holds the buttons of the rows. */
export type Column = readonly [title: string, width?: string];

/** A list of records with fixed column widths (history and administration). */
export function Table({
  caption,
  columns,
  children,
}: {
  caption?: string;
  columns: readonly Column[];
  children: ReactNode;
}) {
  return (
    <table className="w-full table-fixed border-separate border-spacing-0 text-left">
      {caption ? <caption className="sr-only">{caption}</caption> : null}
      <colgroup>
        {columns.map(([title, width]) => (
          <col key={title} className={width} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {columns.map(([title]) => (
            <th
              key={title}
              scope="col"
              className="border-b border-line px-3 pb-3 pt-2 text-caption font-medium text-muted first:pl-4"
            >
              {title || <span className="sr-only">Actions</span>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}
