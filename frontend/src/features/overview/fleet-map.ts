import type { CloudSource, Cluster } from '../../api/inventory'
import type { StatusCell } from '../../components/ui/StatusCells'
import type { SourceStanding } from '../../lib/freshness'
import { age, relativeTime } from '../../lib/format'
import { providerLabels } from '../../lib/providers'
import { clusterStatus, statusMeta, statusWord, type Tone } from '../../lib/status'
import { rankSources, standingMeta } from '../sources/source-standing'

export type FleetRow = {
  id: string
  name: string
  /** "EKS, synced 2m ago", or what is wrong with the picture. */
  note: string
  tone: Tone
  cells: StatusCell[]
}

function note(source: CloudSource, standing: SourceStanding, now: number) {
  if (standing === 'stale') return `${age(source.lastSyncAt ?? '', now)} old`
  if (standing !== 'ok') return standingMeta[standing].word
  return `${providerLabels[source.provider]}, synced ${relativeTime(source.lastSyncAt, now)}`
}

function cell(cluster: Cluster, stale: boolean, now: number): StatusCell {
  const status = clusterStatus(cluster)
  const { tone, inFlight } = statusMeta('cluster', status)
  const word = statusWord('cluster', status)
  return {
    id: cluster.id,
    tone,
    inFlight,
    stale,
    title: `${cluster.name}, ${word}${stale ? ` as of ${relativeTime(cluster.lastSeenAt, now)}` : ''}`,
    to: `/clusters?cluster=${encodeURIComponent(cluster.id)}`,
  }
}

/**
 * A row per enabled source, failing ones first, with a square per cluster.
 * When a source has failed or fallen behind, its squares are the last known
 * picture rather than the current one, and are marked so.
 */
export function fleetRows(
  sources: CloudSource[],
  clusters: Cluster[],
  intervalMs: number,
  now = Date.now(),
): FleetRow[] {
  const bySource = new Map<string, Cluster[]>()
  for (const cluster of clusters) {
    if (cluster.removedAt) continue
    bySource.set(cluster.sourceId, [...(bySource.get(cluster.sourceId) ?? []), cluster])
  }
  return rankSources(
    sources.filter((source) => source.enabled),
    intervalMs,
    now,
  ).map(({ source, standing }) => ({
    id: source.id,
    name: source.name,
    note: note(source, standing, now),
    tone: standingMeta[standing].tone,
    cells: (bySource.get(source.id) ?? []).map((cluster) => cell(cluster, standing !== 'ok', now)),
  }))
}

/** "14 clusters, 3 more than 14 days ago"; no change goes without saying. */
export function fleetSummary(total: number, series: { total: number }[]) {
  const counted = `${total} ${total === 1 ? 'cluster' : 'clusters'}`
  const delta = series.length < 2 ? 0 : total - series[0].total
  if (delta === 0) return counted
  return `${counted}, ${Math.abs(delta)} ${delta > 0 ? 'more' : 'fewer'} than 14 days ago`
}
