import { clockTime } from '../../lib/format'
import { StatusMark } from './StatusMark'
import './RefreshIndicator.css'

type Props = {
  lastUpdated: number | null
  refreshing: boolean
  /** The last request failed; whatever is on screen may be stale. */
  failed?: boolean
  /** Shown before the first successful load. */
  idleLabel?: string
}

/**
 * When what is on screen arrived. A clock time rather than an age, so it never
 * ticks, and no mark unless a refresh failed: a dot here would read as health.
 */
export function RefreshIndicator({
  lastUpdated,
  refreshing,
  failed = false,
  idleLabel = 'Loading…',
}: Props) {
  // A retry keeps saying "failed" until it succeeds, unless nothing has loaded.
  const broken = failed && (lastUpdated !== null || !refreshing)
  const time = lastUpdated === null ? '' : clockTime(lastUpdated)
  return (
    <span className={broken ? 'refresh-indicator is-failed' : 'refresh-indicator'}>
      {broken && <StatusMark tone="err" size={10} />}
      {broken
        ? time
          ? `Refresh failed, showing ${time}`
          : 'Not loaded'
        : time
          ? `Updated ${time}`
          : idleLabel}
    </span>
  )
}
