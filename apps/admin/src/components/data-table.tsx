import type { ReactNode } from 'react'

/**
 * A list of records: a table on wider screens, a stack of cards on phones. The cards come from CSS
 * (`.of-cards` in styles.css), so there's one set of rows for everyone and nothing to keep in step.
 *
 * Turning a table's rows into blocks makes browsers drop its table semantics, so screen readers would
 * stop announcing column headers. Each element states its role, which keeps them at every width.
 */

export interface DataColumn {
  /** The column's heading, also shown above the value on a phone's card. */
  label: string
  /** Shown to screen readers only, such as a column of buttons. */
  hidden?: boolean
}

export function DataTable({
  label,
  columns,
  children,
}: {
  /** Names the table for screen readers, such as "Posts". */
  label: string
  columns: readonly DataColumn[]
  children: ReactNode
}) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: keeps the table's semantics when phones restyle it as cards
    <table className="table of-cards" role="table" aria-label={label}>
      {/* biome-ignore lint/a11y/noRedundantRoles: as above */}
      <thead role="rowgroup">
        {/* biome-ignore lint/a11y/noRedundantRoles: as above */}
        <tr role="row">
          {columns.map((column) => (
            // biome-ignore lint/a11y/noRedundantRoles: as above
            <th key={column.label} scope="col" role="columnheader">
              {column.hidden ? <span className="sr-only">{column.label}</span> : column.label}
            </th>
          ))}
        </tr>
      </thead>
      {/* biome-ignore lint/a11y/noRedundantRoles: as above */}
      <tbody role="rowgroup">{children}</tbody>
    </table>
  )
}

export function DataRow({ children }: { children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: keeps the row's semantics when phones restyle it as a card
    <tr role="row">{children}</tr>
  )
}

/**
 * One value. On a phone's card, `main` spans the card's top, `actions` its foot, and anything else sits
 * in a two-column grid under its column's label.
 */
export function DataCell({
  label,
  kind = 'value',
  wide = false,
  className,
  children,
}: {
  /** The column's label, shown above the value on a phone. */
  label?: string
  kind?: 'main' | 'value' | 'actions'
  /** Takes the card's whole width on a phone, for long values such as email addresses. */
  wide?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <td
      // biome-ignore lint/a11y/noRedundantRoles: keeps the cell's semantics when phones restyle it as a card
      role="cell"
      data-cell={kind}
      {...(wide ? { 'data-wide': '' } : {})}
      {...(kind === 'value' && label ? { 'data-label': label } : {})}
      className={className}
    >
      {children}
    </td>
  )
}

/** A row that spans the whole table, for when the list is empty. */
export function DataEmptyRow({ columns, children }: { columns: number; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: as above
    <tr role="row">
      {/* biome-ignore lint/a11y/noRedundantRoles: as above */}
      <td role="cell" colSpan={columns} data-cell="empty">
        {children}
      </td>
    </tr>
  )
}
