import type { CloudSource, SyncRun } from '../../api/inventory'
import { sourceStanding, type SourceStanding } from '../../lib/freshness'
import { relativeTime } from '../../lib/format'
import type { Tone } from '../../lib/status'

/** How each standing is drawn, and the word that says it without the mark. */
export const standingMeta: Record<SourceStanding, { tone: Tone; word: string }> = {
  ok: { tone: 'ok', word: 'Synced' },
  failed: { tone: 'err', word: 'Last sync failed' },
  stale: { tone: 'warn', word: 'Behind' },
  never: { tone: 'idle', word: 'Not synced yet' },
  disabled: { tone: 'idle', word: 'Disabled' },
}

const worstFirst: SourceStanding[] = ['failed', 'stale', 'never', 'ok', 'disabled']

export type RankedSource = { source: CloudSource; standing: SourceStanding }

/** Sources with their standing, worst first; equals keep the API's order. */
export function rankSources(
  sources: CloudSource[],
  intervalMs: number,
  now = Date.now(),
): RankedSource[] {
  return sources
    .map((source) => ({ source, standing: sourceStanding(source, intervalMs, now) }))
    .sort((a, b) => worstFirst.indexOf(a.standing) - worstFirst.indexOf(b.standing))
}

/** Sources whose clusters may no longer be what the inventory says. */
export function countBehind(sources: CloudSource[], intervalMs: number, now = Date.now()) {
  return sources.filter((source) => {
    const standing = sourceStanding(source, intervalMs, now)
    return standing !== 'ok' && standing !== 'disabled'
  }).length
}

/** "Synced 2m ago", "Failed 3m ago": what happened last, and when. */
export function lastSyncLabel(source: CloudSource, now = Date.now()) {
  if (!source.lastSyncAt) return 'Never synced'
  const when = relativeTime(source.lastSyncAt, now)
  return source.lastSyncStatus === 'failed' ? `Failed ${when}` : `Synced ${when}`
}

/** Why a source is failing: its own record, or its newest run when that has more. */
export function sourceError(source: CloudSource, newest: SyncRun | undefined) {
  if (!source.enabled || source.lastSyncStatus !== 'failed') return ''
  return source.lastSyncError || (newest?.status === 'failed' ? (newest.error ?? '') : '')
}

/** Region names to print; a provider's wildcard stands for all of them. */
export function regionNames(regions: string[]) {
  return regions.some((region) => region === '*' || region === '-') ? ['All regions'] : regions
}
