import type { CloudSource } from '../api/inventory'
import { isOlderThan } from './format'
import { staleAfterMs } from './providers'

/**
 * How far a cloud source's inventory can be trusted:
 *
 * - ok: its last sync is recent enough
 * - failed: its last sync failed, so its clusters are as of an earlier one
 * - stale: nothing failed, but the last sync is too old to rely on
 * - disabled: it is not synced at all, by configuration
 * - never: it has not finished a sync yet
 */
export type SourceStanding = 'ok' | 'failed' | 'stale' | 'disabled' | 'never'

export function sourceStanding(
  source: Pick<CloudSource, 'enabled' | 'lastSyncStatus' | 'lastSyncAt'>,
  intervalMs: number,
  now = Date.now(),
): SourceStanding {
  if (!source.enabled) return 'disabled'
  if (source.lastSyncStatus === 'failed') return 'failed'
  if (!source.lastSyncAt) return 'never'
  return isOlderThan(source.lastSyncAt, staleAfterMs(intervalMs), now) ? 'stale' : 'ok'
}
