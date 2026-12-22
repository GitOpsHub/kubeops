import type { SyncRun } from '../api/inventory'
import { StatusDot } from '../components/ui/StatusDot'
import { useNow } from '../hooks/useNow'
import { syncRunLabel } from '../lib/app-shell'
import { relativeTime } from '../lib/format'
import { syncTriggerLabel } from '../lib/providers'

type Props = {
  run: SyncRun | null
  unavailable: boolean
  /** The shell's automatic sync is discovering stale sources right now. */
  syncing?: boolean
}

/**
 * The fleet's heartbeat: how the most recent discovery run went and when. It
 * deliberately carries no live-region role — it refreshes on a timer and
 * would otherwise talk over whatever the operator is doing.
 */
export function SyncReadout({ run, unavailable, syncing = false }: Props) {
  const now = useNow()
  const title = syncing
    ? 'Syncing sources…'
    : unavailable && !run
      ? 'Sync status unavailable'
      : syncRunLabel(run)
  return (
    <div
      className="sync-readout"
      title={run ? `${run.sourceName} · ${syncTriggerLabel(run.trigger)}` : undefined}
    >
      <StatusDot
        domain="run"
        status={syncing ? 'running' : unavailable ? null : run?.status}
        className="sync-dot"
      />
      <div className="sync-readout-copy">
        <strong>{title}</strong>
        <span className="num">
          {run
            ? `${run.sourceName} · ${relativeTime(run.completedAt ?? run.queuedAt, now)}`
            : 'No activity yet'}
        </span>
      </div>
    </div>
  )
}
