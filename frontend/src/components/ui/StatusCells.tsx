import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { Tone } from '../../lib/status'
import { StatusMark } from './StatusMark'
import { Tooltip } from './Tooltip'
import './StatusCells.css'

export type StatusCell = {
  id: string
  tone: Tone
  inFlight?: boolean
  /** The reading is old; the square is hatched because it can no longer vouch for itself. */
  stale?: boolean
  /** Says everything the square shows, e.g. "payments-pci, Degraded". */
  title: string
  to?: string
}

type Props = {
  /** Names the group; for `sm` it is the whole accessible text, so make it a summary. */
  label: string
  items: StatusCell[]
  size?: 'md' | 'sm'
}

function cellProps(item: StatusCell) {
  return {
    className: item.stale ? 'status-cell is-stale' : 'status-cell',
    'data-tone': item.tone,
  }
}

function mark(item: StatusCell): ReactNode {
  // Healthy is the absence of a mark, so trouble is the only thing drawn.
  if (item.stale || item.tone === 'ok') return null
  return <StatusMark tone={item.tone} inFlight={item.inFlight} size={12} />
}

/**
 * One square per real thing: a cluster, a sync run. `md` squares are links
 * with a hint; `sm` is a strip read as one image.
 */
export function StatusCells({ label, items, size = 'md' }: Props) {
  if (size === 'sm') {
    return (
      <span className="status-cells status-cells--sm" role="img" aria-label={label}>
        {items.map((item) => (
          <span key={item.id} {...cellProps(item)} title={item.title} />
        ))}
      </span>
    )
  }
  return (
    <ul className="status-cells" aria-label={label}>
      {items.map((item) => (
        <li key={item.id}>
          <Tooltip content={item.title}>
            {item.to ? (
              <Link to={item.to} aria-label={item.title} {...cellProps(item)}>
                {mark(item)}
              </Link>
            ) : (
              <span role="img" aria-label={item.title} {...cellProps(item)}>
                {mark(item)}
              </span>
            )}
          </Tooltip>
        </li>
      ))}
    </ul>
  )
}
