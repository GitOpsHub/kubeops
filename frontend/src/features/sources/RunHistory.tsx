import type { SyncRun } from '../../api/inventory'
import { StatusCells } from '../../components/ui/StatusCells'
import { useNow } from '../../hooks/useNow'
import { plural, relativeTime } from '../../lib/format'
import { syncTriggerLabel } from '../../lib/providers'
import { statusMeta } from '../../lib/status'
import { formatDuration, runDurationMs } from './run-format'

type Props = {
  /** Newest first, as the API returns them. */
  runs: SyncRun[]
  /** The most runs the strip holds. */
  slots?: number
  /** Names the strip, e.g. the source it belongs to. */
  label: string
}

/**
 * A source's recent runs as a strip, oldest left, newest right: a glance says
 * whether syncs have been reliable. It is one image to assistive technology,
 * named with the tally, because twenty squares read aloud would be noise.
 */
export function RunHistory({ runs, slots = 20, label }: Props) {
  const now = useNow()
  const shown = runs.slice(0, slots).reverse()
  if (shown.length === 0) return <span className="cell-muted">No recent runs</span>

  const counts = new Map<string, number>()
  for (const run of shown) counts.set(run.status, (counts.get(run.status) ?? 0) + 1)
  const tally = [...counts.entries()].map(([status, count]) => `${count} ${status}`).join(', ')

  return (
    <StatusCells
      size="sm"
      label={`${label}: last ${plural(shown.length, 'run')}, ${tally}`}
      items={shown.map((run) => {
        const meta = statusMeta('run', run.status)
        const duration = runDurationMs(run, now)
        return {
          id: run.id,
          tone: meta.tone,
          inFlight: meta.inFlight,
          title: [
            meta.label,
            syncTriggerLabel(run.trigger),
            relativeTime(run.queuedAt, now),
            duration === null ? '' : formatDuration(duration),
          ]
            .filter(Boolean)
            .join(', '),
        }
      })}
    />
  )
}
