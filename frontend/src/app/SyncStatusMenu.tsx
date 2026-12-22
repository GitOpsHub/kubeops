import { useNavigate } from 'react-router-dom'
import type { SyncRun } from '../api/inventory'
import { Button } from '../components/ui/Button'
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '../components/ui/Menu'
import { Status } from '../components/ui/Status'
import { StatusMark } from '../components/ui/StatusMark'
import { useNow } from '../hooks/useNow'
import { syncReadout } from '../lib/app-shell'
import { relativeTime } from '../lib/format'
import { describeInterval, syncTriggerLabel } from '../lib/providers'

const recentRunCount = 5

type Props = {
  runs: SyncRun[]
  /** Nothing has been loaded yet. */
  loading: boolean
  unavailable: boolean
  /** The shell's automatic sync is discovering stale sources right now. */
  syncing: boolean
  /** How often each source is due, as the API reports it. */
  syncIntervalMs: number
}

/**
 * Discovery at a glance, and its last few runs one click away. Each run opens
 * its source, where it can be synced again. Stale sources sync by themselves
 * (useAutoSync), so the menu says how often rather than offering a button.
 *
 * It carries no live-region role: it refreshes on a timer and would talk over
 * whatever the operator is doing.
 */
export function SyncStatusMenu({ runs, loading, unavailable, syncing, syncIntervalMs }: Props) {
  const navigate = useNavigate()
  const now = useNow()
  const readout = syncReadout(runs, { loading, unavailable, syncing }, now)

  return (
    <Menu
      className="sync-menu"
      trigger={
        <Button
          variant="ghost"
          className="sync-menu-trigger"
          data-tone={readout.tone}
          aria-label={`Sync status: ${readout.text}`}
        >
          <StatusMark tone={readout.tone} inFlight={readout.inFlight} />
          <span className="sync-menu-trigger-label num">{readout.text}</span>
        </Button>
      }
    >
      <MenuLabel>Recent sync runs</MenuLabel>
      {runs.length === 0 && (
        <p className="sync-menu-note">
          {unavailable
            ? 'Sync activity could not be loaded.'
            : loading
              ? 'Loading sync activity.'
              : 'No source has synced yet.'}
        </p>
      )}
      {runs.slice(0, recentRunCount).map((run) => (
        <MenuItem
          key={run.id}
          onSelect={() => navigate(`/sources?source=${encodeURIComponent(run.sourceId)}`)}
        >
          <span className="sync-menu-run">
            <span className="sync-menu-run-name truncate">{run.sourceName}</span>
            <span className="sync-menu-run-meta num">
              {syncTriggerLabel(run.trigger)}, {relativeTime(run.queuedAt, now)}
            </span>
          </span>
          <Status domain="run" status={run.status} />
        </MenuItem>
      ))}
      <MenuSeparator />
      <p className="sync-menu-note">
        Sources sync automatically every {describeInterval(syncIntervalMs)}.
      </p>
      <MenuItem onSelect={() => navigate('/sources')}>View cloud sources</MenuItem>
    </Menu>
  )
}
