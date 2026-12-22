import { Fragment, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { useOverflow } from '../../hooks/useOverflow'
import { maxWidth } from '../../lib/breakpoints'
import type { Tone } from '../../lib/status'
import { sortState, type SortDirection } from './table-sort'
import './DataTable.css'

export type { SortDirection }

export type Column<T> = {
  id: string
  header: ReactNode
  cell: (row: T) => ReactNode
  /** Makes the header a sort button; the table stays controlled by the caller. */
  sortable?: boolean
  align?: 'start' | 'end'
  className?: string
  /** Header-only accessible name, for columns with no visible header. */
  headerLabel?: string
  /** Keeps a column readable before the table starts to scroll, e.g. 160. */
  minWidth?: number
  /**
   * The cell that names its row (`th scope="row"`). In a `flush` table this is
   * the first column with a visible header unless a column claims it.
   */
  rowHeader?: boolean
}

type Props<T> = {
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => string
  label: string
  sort?: { column: string; direction: SortDirection }
  onSort?: (column: string) => void
  /**
   * Makes each row focusable and activatable with Enter or Space as well as a
   * click, so a row that opens something is not mouse-only.
   */
  onRowClick?: (row: T) => void
  /**
   * Turn off when every row already holds a button to the same place, so the
   * keyboard path is one tab stop per row rather than two.
   */
  focusableRows?: boolean
  rowClassName?: (row: T) => string
  /** Accessible name for an activatable row. */
  rowLabel?: (row: T) => string
  /**
   * Detail drawn in a full-width row under its parent, e.g. a nested table.
   * Return null for a collapsed row; the caller owns which rows are open.
   */
  renderExpanded?: (row: T) => ReactNode
  /** Id of the expanded row, for the toggle's `aria-controls`. */
  expandedRowId?: (row: T) => string
  className?: string
  /**
   * `flush` runs edge to edge on the sheet: the first and last cells pad to
   * the page's shared edge and the header row stays in view while scrolling.
   */
  variant?: 'table' | 'flush'
  /**
   * Draws each row on a phone, where the table becomes a list and never
   * scrolls sideways. When a row opens something, put the link or button that
   * opens it in here: the list item itself only takes clicks.
   */
  mobile?: (row: T) => ReactNode
  /** Marks a row that needs attention with an inset at the sheet's edge. */
  rowTone?: (row: T) => Tone | undefined
}

export function SortCaret({ active, direction }: { active: boolean; direction: SortDirection }) {
  return (
    <svg
      className={active ? 'sort-caret is-active' : 'sort-caret'}
      viewBox="0 0 10 14"
      aria-hidden="true"
    >
      <path className={active && direction === 'asc' ? 'is-on' : ''} d="M2 5.5 5 2.5l3 3" />
      <path className={active && direction === 'desc' ? 'is-on' : ''} d="M2 8.5l3 3 3-3" />
    </svg>
  )
}

// A row is only marked for trouble; a mark on every row would mark nothing.
function edgeTone(tone: Tone | undefined) {
  return tone === 'err' || tone === 'warn' ? tone : undefined
}

/**
 * A plain semantic table with horizontal scroll inside its own frame, optional
 * sortable headers, and an optional list form for phones. Sorting stays with the caller so the
 * sort state can live wherever the page keeps it (the URL, local state).
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  label,
  sort,
  onSort,
  onRowClick,
  focusableRows = true,
  rowClassName,
  rowLabel,
  renderExpanded,
  expandedRowId,
  className = '',
  variant = 'table',
  mobile,
  rowTone,
}: Props<T>) {
  const isPhone = useMediaQuery(maxWidth('sm'))
  const frameRef = useRef<HTMLDivElement>(null)
  const scrolls = useOverflow(frameRef, 'x')
  const headerColumn =
    columns.find((column) => column.rowHeader) ??
    (variant === 'flush' ? columns.find((column) => !column.headerLabel) : undefined)
  const rowFocus = Boolean(onRowClick) && focusableRows

  function handleKeyDown(event: KeyboardEvent<HTMLTableRowElement>, row: T) {
    // Only the row itself: a key press on a button inside it is that button's.
    if (event.target !== event.currentTarget) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onRowClick?.(row)
    }
  }

  if (mobile && isPhone) {
    return (
      <ul className={`row-list ${className}`.trim()} aria-label={label}>
        {rows.map((row) => {
          const expanded = renderExpanded?.(row)
          return (
            <li
              key={rowKey(row)}
              className={
                `${onRowClick ? 'is-clickable ' : ''}${rowClassName?.(row) ?? ''}`.trim() ||
                undefined
              }
              data-row-tone={edgeTone(rowTone?.(row))}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
            >
              {mobile(row)}
              {expanded != null && expanded !== false && (
                <div className="row-list-expanded" id={expandedRowId?.(row)}>
                  {expanded}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <div
      ref={frameRef}
      className={`table-scroll table-scroll--${variant}${scrolls ? ' is-scrolling' : ''} ${className}`.trim()}
      // Only a frame that scrolls needs a stop of its own for the arrow keys.
      {...(scrolls ? { tabIndex: 0, role: 'region', 'aria-label': `${label}, scrollable` } : {})}
    >
      <table className="data-table" aria-label={label}>
        <thead>
          <tr>
            {columns.map((column) => {
              const active = sort?.column === column.id
              return (
                <th
                  key={column.id}
                  scope="col"
                  className={
                    `${column.className ?? ''}${column.align === 'end' ? ' is-end' : ''}`.trim() ||
                    undefined
                  }
                  style={column.minWidth ? { minWidth: column.minWidth } : undefined}
                  aria-sort={
                    column.sortable && sort ? sortState(active, sort.direction) : undefined
                  }
                >
                  {/* Real text, not aria-label: an empty header cell reads as
                      a missing header to screen readers and to axe. */}
                  {column.headerLabel && <span className="sr-only">{column.headerLabel}</span>}
                  {column.sortable && onSort ? (
                    <button type="button" className="column-sort" onClick={() => onSort(column.id)}>
                      {column.header}
                      <SortCaret active={active} direction={sort?.direction ?? 'asc'} />
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const key = rowKey(row)
            const expanded = renderExpanded?.(row)
            return (
              <Fragment key={key}>
                <tr
                  className={
                    `${onRowClick ? 'is-clickable ' : ''}${rowClassName?.(row) ?? ''}`.trim() ||
                    undefined
                  }
                  data-row-tone={edgeTone(rowTone?.(row))}
                  tabIndex={rowFocus ? 0 : undefined}
                  aria-label={rowFocus ? rowLabel?.(row) : undefined}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  onKeyDown={rowFocus ? (event) => handleKeyDown(event, row) : undefined}
                >
                  {columns.map((column) => {
                    const cellClass =
                      `${column.className ?? ''}${column.align === 'end' ? ' is-end' : ''}`.trim() ||
                      undefined
                    return column === headerColumn ? (
                      <th key={column.id} scope="row" className={cellClass}>
                        {column.cell(row)}
                      </th>
                    ) : (
                      <td key={column.id} className={cellClass}>
                        {column.cell(row)}
                      </td>
                    )
                  })}
                </tr>
                {expanded != null && expanded !== false && (
                  <tr className="expanded-row" id={expandedRowId?.(row)}>
                    <td colSpan={columns.length}>{expanded}</td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
