import type { Provider } from '../../api/inventory'
import type { AttentionItem, Overview } from '../../api/overview'
import type { ChartColor } from '../../components/charts/chart-utils'
import { providerLabels, providers } from '../../lib/providers'
import { normalise, statusMeta, statusWord, type StatusDomain, type Tone } from '../../lib/status'

/**
 * The arithmetic behind the Overview, kept out of the page so it can be tested
 * without rendering and so a missing count never turns into NaN on screen.
 */

export type CountSegment = {
  id: string
  label: string
  value: number
  tone: ChartColor
}

/**
 * Status counts in a fixed order, so a state keeps its place as the counts
 * move. Values the order does not know are appended rather than dropped, and
 * states nothing is in are left out.
 */
export function statusSegments(
  domain: StatusDomain,
  counts: Record<string, number> | undefined,
  order: string[],
): CountSegment[] {
  const entries = Object.entries(counts ?? {})
  const known = new Set(order.map(normalise))
  const keys = [
    ...order.map((key) => entries.find(([name]) => normalise(name) === normalise(key))?.[0] ?? key),
    ...entries.map(([name]) => name).filter((name) => !known.has(normalise(name))),
  ]
  return keys
    .map((key) => ({
      id: key,
      label: statusWord(domain, key),
      value: count(counts?.[key]),
      tone: statusMeta(domain, key).tone,
    }))
    .filter((segment) => segment.value > 0)
}

export const applicationStatusOrder = ['failed', 'partial', 'progressing', 'healthy']
export const targetHealthOrder = [
  'Healthy',
  'Progressing',
  'Suspended',
  'Degraded',
  'Missing',
  'Unknown',
]
export const targetSyncOrder = ['Synced', 'OutOfSync', 'Unknown']

/** Providers in their display order; any this UI does not know add up to Other. */
export function providerCounts(byProvider: Record<string, number> | undefined) {
  const known: { id: string; provider: Provider | null; label: string; value: number }[] = providers
    .map((provider) => ({
      id: provider,
      provider,
      label: providerLabels[provider],
      value: count(byProvider?.[provider]),
    }))
    .filter((entry) => entry.value > 0)
  const other = Object.entries(byProvider ?? {})
    .filter(([provider]) => !(providers as string[]).includes(provider))
    .reduce((sum, [, value]) => sum + count(value), 0)
  if (other > 0) known.push({ id: 'other', provider: null, label: 'Other', value: other })
  return known
}

/** "10 of 14 runs succeeded in the last 24 h, 1 running". */
export function runsSummary(last24h: Overview['syncRuns']['last24h']) {
  const succeeded = count(last24h.succeeded)
  const completed = succeeded + count(last24h.failed)
  const running = count(last24h.running)
  const outcome =
    completed === 0
      ? 'No runs finished in the last 24 h'
      : `${succeeded} of ${completed} ${completed === 1 ? 'run' : 'runs'} succeeded in the last 24 h`
  return running > 0 ? `${outcome}, ${running} running` : outcome
}

/** Which statuses an attention item's kind reports. */
export const attentionDomains: Record<AttentionItem['kind'], StatusDomain> = {
  application: 'lifecycle',
  cluster: 'cluster',
  source: 'run',
}

const toneSeverity: Tone[] = ['err', 'warn', 'info', 'idle', 'ok']

/**
 * Worst first by the mark each item is drawn with. The API ranks a partial
 * release level with a degraded cluster, which put a red mark under amber ones;
 * within one tone its order stands.
 */
export function worstFirst(items: AttentionItem[]) {
  const severity = (item: AttentionItem) =>
    toneSeverity.indexOf(statusMeta(attentionDomains[item.kind] ?? 'lifecycle', item.status).tone)
  return [...items].sort((a, b) => severity(a) - severity(b))
}

/**
 * Why an item is listed. A release's message comes from its failed targets and
 * can be empty; the row then says what its status alone means.
 */
export function attentionReason({ kind, status, message }: AttentionItem) {
  if (message?.trim()) return message
  const key = normalise(status)
  if (kind === 'application' && key === 'partial') {
    return 'Some targets failed or were offboarded; no message was reported'
  }
  if (kind === 'application' && key === 'failed') {
    return 'Every target failed; no message was reported'
  }
  if (kind === 'source' && key === 'failed') return 'The last sync failed; no message was reported'
  return `Reported as ${statusWord(attentionDomains[kind] ?? 'lifecycle', status).toLowerCase()}, with no message`
}

/** Nothing discovered, onboarded, synced, or failing: the first-run state. */
export function isEmptyFleet(overview: Overview) {
  return (
    count(overview.clusters.total) === 0 &&
    count(overview.applications.total) === 0 &&
    overview.syncRuns.recent.length === 0 &&
    overview.attention.length === 0
  )
}

function count(value: number | undefined | null) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}
