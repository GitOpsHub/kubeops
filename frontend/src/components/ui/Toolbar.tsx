import type { ReactNode } from 'react'
import { useDebouncedValue } from '../../hooks/useDebouncedValue'
import './Toolbar.css'

const settleMs = 300

type Props = {
  /** Names the group of controls, e.g. "Filter clusters". */
  label: string
  /** A `SearchInput`. */
  search?: ReactNode
  /** Segments and `FilterMenu`s; they scroll sideways on a phone. */
  filters?: ReactNode
  /** Controls at the right end, e.g. a view switch. */
  end?: ReactNode
  /** Removable active filters, on a line of their own. */
  chips?: ReactNode
  /**
   * What the list below holds, e.g. "4 of 14 clusters". Pass an empty string
   * until the first load: a count that is not known yet is not 0.
   */
  summary: string
}

/**
 * The one row of controls above a list. `summary` is that list's only live
 * region, and it waits for typing to settle so a screen reader hears the
 * result rather than every step towards it.
 */
export function Toolbar({ label, search, filters, end, chips, summary }: Props) {
  const settled = useDebouncedValue(summary, settleMs)
  return (
    <div className="toolbar" role="group" aria-label={label}>
      <div className="toolbar-row">
        {search && <div className="toolbar-search">{search}</div>}
        {filters && <div className="toolbar-filters">{filters}</div>}
        <span className="toolbar-summary" role="status">
          {settled}
        </span>
        {end && <div className="toolbar-end">{end}</div>}
      </div>
      {chips && <div className="toolbar-chips">{chips}</div>}
    </div>
  )
}
