import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, render, screen, within } from '@testing-library/react'
import { DataCell, DataEmptyRow, DataRow, DataTable } from '../src/components/data-table'

/**
 * The lists' table pieces. Phones restyle them as cards with CSS, which happy-dom doesn't apply, so
 * these check what the CSS relies on and what keeps the table readable to screen readers at any width.
 */

afterEach(() => cleanup())

const people = (rows: { name: string; email: string }[]) =>
  render(
    <DataTable
      label="People"
      columns={[{ label: 'Name' }, { label: 'Email' }, { label: 'Actions', hidden: true }]}
    >
      {rows.map((row) => (
        <DataRow key={row.email}>
          <DataCell kind="main">{row.name}</DataCell>
          <DataCell label="Email" wide>
            {row.email}
          </DataCell>
          <DataCell kind="actions">
            <button type="button">Edit {row.name}</button>
          </DataCell>
        </DataRow>
      ))}
      {rows.length === 0 ? <DataEmptyRow columns={3}>Nobody yet.</DataEmptyRow> : null}
    </DataTable>,
  )

describe('a list of records', () => {
  test('stays a named table with its column headings, whatever the screen width', () => {
    people([{ name: 'Ada', email: 'ada@example.com' }])
    const table = screen.getByRole('table', { name: 'People' })
    expect(table.classList.contains('of-cards')).toBe(true)
    const headings = within(table).getAllByRole('columnheader')
    expect(headings.map((heading) => heading.textContent)).toEqual(['Name', 'Email', 'Actions'])
    // A column of buttons is named for screen readers only.
    expect(headings[2]?.querySelector('.sr-only')).not.toBeNull()
    expect(within(table).getAllByRole('row')).toHaveLength(2)
    expect(within(table).getAllByRole('cell')).toHaveLength(3)
  })

  test('marks each cell for the phone’s card: its part, its label, and whether it’s wide', () => {
    people([{ name: 'Ada', email: 'ada@example.com' }])
    const [main, email, actions] = screen.getAllByRole('cell')
    expect(main?.dataset['cell']).toBe('main')
    expect(main?.hasAttribute('data-label')).toBe(false)
    expect(email?.dataset['cell']).toBe('value')
    expect(email?.dataset['label']).toBe('Email')
    expect(email?.hasAttribute('data-wide')).toBe(true)
    expect(actions?.dataset['cell']).toBe('actions')
    expect(actions?.hasAttribute('data-label')).toBe(false)
  })

  test('an empty list spans the whole table', () => {
    people([])
    const cell = screen.getByRole('cell')
    expect(cell.getAttribute('colspan')).toBe('3')
    expect(cell.dataset['cell']).toBe('empty')
    expect(cell.textContent).toBe('Nobody yet.')
  })
})
