import type { ApplicationDeployment } from '../api/onboarding'

/**
 * Status interpretation shared by everything that draws one. Keeping it out of
 * the components means "failed" resolves to the same
 * tone wherever it is drawn, and the mapping is testable on its own.
 */

export type Tone = 'ok' | 'warn' | 'err' | 'info' | 'idle'

/**
 * Where a status value comes from. The same word can mean different things in
 * different places — "running" is a settled GKE cluster but a sync run still
 * in flight — so every lookup names its domain.
 *
 * - lifecycle: an onboarding or one of its deployment targets
 * - cluster: a discovered cluster or node pool
 * - run: a cloud-source sync run
 * - health: Argo CD workload health
 * - sync: Argo CD sync status
 * - operation: an Argo CD sync operation's phase
 */
export type StatusDomain = 'lifecycle' | 'cluster' | 'run' | 'health' | 'sync' | 'operation'

/** A glyph hint for components that draw an icon beside the tone. */
export type StatusIcon = 'ok' | 'warn' | 'err' | 'progress' | 'paused' | 'unknown' | 'removed'

export type StatusMeta = {
  tone: Tone
  /** The one display label for this value, e.g. "Out of Sync" for OutOfSync. */
  label: string
  icon?: StatusIcon
  /** Work still in flight: its indicator pulses. */
  inFlight: boolean
}

type Entry = [tone: Tone, label: string, icon?: StatusIcon, inFlight?: boolean]

const ok = (label: string): Entry => ['ok', label, 'ok']
const warn = (label: string): Entry => ['warn', label, 'warn']
const err = (label: string): Entry => ['err', label, 'err']
const idle = (label: string, icon: StatusIcon = 'unknown'): Entry => ['idle', label, icon]
const working = (label: string, tone: Tone = 'info'): Entry => [tone, label, 'progress', true]

// Keys are normalised (lower case, no spaces) so "OutOfSync", "Out of Sync",
// and "outofsync" all land on the same row.
const table: Record<StatusDomain, Record<string, Entry>> = {
  lifecycle: {
    healthy: ok('Healthy'),
    progressing: working('Progressing'),
    creating: working('Creating'),
    partial: warn('Partial'),
    failed: err('Failed'),
    offboarded: idle('Offboarded', 'removed'),
  },
  cluster: {
    active: ok('Active'),
    running: ok('Running'),
    ready: ok('Ready'),
    succeeded: ok('Succeeded'),
    creating: working('Creating'),
    provisioning: working('Provisioning'),
    updating: working('Updating'),
    upgrading: working('Upgrading'),
    reconciling: working('Reconciling'),
    pending: working('Pending'),
    starting: working('Starting'),
    scaling: working('Scaling'),
    stale: warn('Stale'),
    degraded: err('Degraded'),
    error: err('Error'),
    failed: err('Failed'),
    canceled: err('Canceled'),
    deleting: working('Deleting', 'warn'),
    stopping: working('Stopping', 'warn'),
    stopped: idle('Stopped', 'paused'),
    removed: idle('Removed', 'removed'),
    unknown: idle('Unknown'),
  },
  run: {
    queued: working('Queued'),
    running: working('Running'),
    succeeded: ok('Succeeded'),
    failed: err('Failed'),
    // A source's standing, derived from its latest run.
    stale: warn('Stale'),
    disabled: idle('Disabled', 'paused'),
    unknown: idle('Unknown'),
  },
  health: {
    healthy: ok('Healthy'),
    progressing: working('Progressing'),
    suspended: idle('Suspended', 'paused'),
    degraded: err('Degraded'),
    missing: err('Missing'),
    unknown: idle('Unknown'),
  },
  sync: {
    synced: ok('Synced'),
    outofsync: warn('Out of Sync'),
    progressing: working('Syncing'),
    unknown: idle('Unknown'),
  },
  operation: {
    running: working('Running'),
    terminating: working('Terminating', 'warn'),
    succeeded: ok('Succeeded'),
    failed: err('Failed'),
    error: err('Error'),
  },
}

export function normalise(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, '')
}

/**
 * Everything the UI needs to draw a status: its tone, its canonical label,
 * an icon hint, and whether it is still in flight. Values the table does not
 * know read as neutral and keep their own wording, so a new state from the
 * API still shows up rather than vanishing into "Unknown".
 */
export function statusMeta(domain: StatusDomain, value: string | null | undefined): StatusMeta {
  const key = normalise(value ?? '')
  const entry = table[domain][key]
  if (!entry) {
    return { tone: 'idle', label: value?.trim() || 'Unknown', icon: 'unknown', inFlight: false }
  }
  const [tone, label, icon, inFlight = false] = entry
  return { tone, label, icon, inFlight }
}

/** The status as a word in running UI text: the label, in sentence case. */
export function statusWord(domain: StatusDomain, value: string | null | undefined) {
  const { label } = statusMeta(domain, value)
  return label === 'Out of Sync' ? 'Out of sync' : label
}

/**
 * A cluster's health in one vocabulary across providers. The steady state is
 * ACTIVE on EKS, RUNNING on GKE, and Succeeded on AKS; all three read as
 * active. Anything else — changing, broken — keeps the provider's own word, so
 * a problem is never smoothed over, and a missing status reads as unknown
 * rather than healthy. Removed clusters read as removed whatever came last.
 */
export function clusterStatus(cluster: { status: string; removedAt: string | null }) {
  if (cluster.removedAt) return 'removed'
  const status = normalise(cluster.status)
  if (!status || status === 'status_unspecified') return 'unknown'
  return statusMeta('cluster', status).tone === 'ok' ? 'active' : status
}

// Worst first. Unknown outranks Degraded: a target KubeOps cannot read may be
// hiding any of the states below it.
const healthOrder = ['unknown', 'degraded', 'missing', 'progressing', 'suspended', 'healthy']
const syncOrder = ['outofsync', 'progressing', 'unknown', 'synced']

function rankIn(order: string[], value: string | null | undefined) {
  const index = order.indexOf(normalise(value ?? ''))
  // An empty or unrecognised value tells us nothing, which is what Unknown means.
  return index === -1 ? order.indexOf('unknown') : index
}

/** Severity of an Argo CD health status; 0 is the worst. */
export function healthRank(status: string | null | undefined) {
  return rankIn(healthOrder, status)
}

/** Severity of an Argo CD sync status; 0 is the worst. */
export function syncRank(status: string | null | undefined) {
  return rankIn(syncOrder, status)
}

type RankedTarget = Pick<
  ApplicationDeployment,
  'status' | 'healthStatus' | 'syncStatus' | 'clusterName'
>

/** Worst target first: a failed rollout, then health, then sync, then name. */
export function compareTargets(a: RankedTarget, b: RankedTarget) {
  return (
    Number(b.status === 'failed') - Number(a.status === 'failed') ||
    healthRank(a.healthStatus) - healthRank(b.healthStatus) ||
    syncRank(a.syncStatus) - syncRank(b.syncStatus) ||
    a.clusterName.localeCompare(b.clusterName)
  )
}

/** The target to look at first, or undefined when there are none. */
export function worstTarget<T extends RankedTarget>(targets: T[]): T | undefined {
  return [...targets].sort(compareTargets)[0]
}

/**
 * The sync/health pair a collapsed release shows. Each axis takes its own worst
 * value: one target may be drifted while another is degraded, and reading both
 * from a single target would hide one of the two.
 */
export function rollupState(targets: ApplicationDeployment[]) {
  if (targets.length === 0) return { syncStatus: '', healthStatus: '' }
  const worst = (rank: (value: string) => number, values: string[]) =>
    values.reduce((current, value) => (rank(value) < rank(current) ? value : current))
  return {
    syncStatus: worst(
      syncRank,
      targets.map((target) => target.syncStatus),
    ),
    healthStatus: worst(
      healthRank,
      targets.map((target) => target.healthStatus),
    ),
  }
}
