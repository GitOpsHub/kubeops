import type { SyncRun } from '../api/inventory'
import { relativeTime } from './format'
import type { Tone } from './status'

/**
 * What a routed page may tell the shell around it. Kept deliberately small:
 * the shell owns layout and the sync readout, pages own their data.
 */

export type ApplicationTopbarState = {
  /** Shown as the last breadcrumb in place of the application's ID. */
  name: string
}

export type AppShellContext = {
  setApplicationTopbar: (state: ApplicationTopbarState | null) => void
  /** Refreshes the header's sync readout, e.g. right after queueing a sync. */
  refreshSyncStatus: () => Promise<void>
  /**
   * When the shell's automatic sync last discovered anything. Inventory pages
   * reload when it changes instead of waiting for their next poll.
   */
  lastAutoSyncAt: number | null
  /** How often each cloud source is due for discovery (SYNC_INTERVAL). */
  syncIntervalMs: number
}

type ReadoutRun = Pick<SyncRun, 'sourceId' | 'sourceName' | 'status' | 'queuedAt' | 'completedAt'>

export type SyncReadout = { tone: Tone; inFlight: boolean; text: string }

/** Queued and running runs have no meaningful "ago" yet; they are still happening. */
export function isRunInFlight(run: { status: string } | null) {
  return run?.status === 'queued' || run?.status === 'running'
}

/**
 * Discovery in one line, worst news first: a source whose newest run failed,
 * then work in flight, then when anything last synced. A running sync must not
 * hide that another source has just failed.
 *
 * `runs` is newest first. A source that failed and is now being retried counts
 * as in flight, since only its newest run is read.
 */
export function syncReadout(
  runs: ReadoutRun[],
  { loading, unavailable, syncing }: { loading: boolean; unavailable: boolean; syncing: boolean },
  now: number,
): SyncReadout {
  if (unavailable) return { tone: 'idle', inFlight: false, text: 'Sync status unavailable' }

  const newest = new Map<string, ReadoutRun>()
  for (const run of runs) if (!newest.has(run.sourceId)) newest.set(run.sourceId, run)
  const latest = [...newest.values()]

  const failed = latest.filter((run) => run.status === 'failed')
  if (failed.length > 0) {
    const when = relativeTime(failed[0].completedAt ?? failed[0].queuedAt, now)
    return {
      tone: 'err',
      inFlight: false,
      text:
        failed.length === 1
          ? `${failed[0].sourceName} failed ${when}`
          : `${failed.length} sources failed, latest ${when}`,
    }
  }

  const running = latest.filter(isRunInFlight)
  if (running.length > 0 || syncing) {
    return {
      tone: 'info',
      inFlight: true,
      text: running.length === 1 ? `Syncing ${running[0].sourceName}` : 'Syncing sources',
    }
  }

  if (runs.length === 0) {
    return { tone: 'idle', inFlight: false, text: loading ? 'Checking sync status' : 'No sync yet' }
  }
  return {
    tone: 'ok',
    inFlight: false,
    text: `Synced ${relativeTime(runs[0].completedAt ?? runs[0].queuedAt, now)}`,
  }
}
