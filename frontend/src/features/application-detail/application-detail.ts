import {
  getApplicationOnboarding,
  getApplicationOnboardings,
  type ApplicationDeployment,
  type ApplicationOnboarding,
  type ResourceNode,
} from '../../api/onboarding'
import type { ArgoAppStatus, ArgoOperation } from '../../api/argo'
import { compareEnvironments } from '../../lib/environments'
import { normalise } from '../../lib/status'
import {
  currentPhaseLabel,
  isInFlightPhase,
  operationCount,
  operationOutcome,
} from '../argo/operation-phases'

export type ApplicationEndpoint = {
  label: string
  url: string
}

export type SyncSummary = 'Synced' | 'Out of Sync' | 'Sync pending'

export function releaseScope(record: ApplicationOnboarding) {
  return `${record.environment}-${record.region}`
}

/**
 * One option per release for the switcher. The environment is enough to tell
 * releases apart until two of them share one; only then is the region added.
 */
export function releaseOptions(releases: ApplicationOnboarding[]) {
  return releases.map((release) => {
    const shared = releases.filter((other) => other.environment === release.environment).length > 1
    return {
      value: release.id,
      label: shared ? `${release.environment} ${release.region}` : release.environment,
      ariaLabel: `View ${releaseScope(release)} release`,
      title: releaseScope(release),
    }
  })
}

/** " on 2 of 3" when some but not all targets have drifted. */
export function driftedShare(targets: ApplicationDeployment[]) {
  const drifted = targets.filter((target) => normalise(target.syncStatus) === 'outofsync').length
  return drifted > 0 && drifted < targets.length ? ` on ${drifted} of ${targets.length}` : ''
}

export type OperationNote = { text: string; running: boolean }

/**
 * What a target's row says about its Argo CD operation: how far a running one
 * is, or that the last one did not finish. A sync that went well says nothing.
 */
export function operationNote(operation: ArgoOperation | null | undefined): OperationNote | null {
  if (!operation) return null
  if (isInFlightPhase(operation.phase)) {
    const outcome = operationOutcome(operation)
    if (outcome === 'terminating') return { text: 'Terminating sync', running: true }
    const count = operationCount(operation)
    const where = count
      ? `${count.done} of ${count.total} resources`
      : currentPhaseLabel(operation)
          .toLowerCase()
          .replace(/(pre|post)sync/, '$1-sync')
    return { text: `${operation.dryRun ? 'Dry run' : 'Syncing'}, ${where}`, running: true }
  }
  const outcome = operationOutcome(operation)
  if (outcome !== 'failed' && outcome !== 'terminated') return null
  return { text: `Last ${operation.dryRun ? 'dry run' : 'sync'} ${outcome}`, running: false }
}

/** The targets with an operation in flight, for the page's one-line summary. */
export function runningTargets(
  targets: ApplicationDeployment[],
  statuses: Record<string, ArgoAppStatus | undefined>,
) {
  return targets.filter((target) => isInFlightPhase(statuses[target.id]?.operation?.phase))
}

export function releaseSyncStatus(targets: ApplicationDeployment[]): SyncSummary {
  const statuses = targets.map((target) => normalise(target.syncStatus))
  if (statuses.length > 0 && statuses.every((status) => status === 'synced')) return 'Synced'
  if (statuses.some((status) => status === 'outofsync')) return 'Out of Sync'
  return 'Sync pending'
}

/**
 * Why each cluster failed, as the API recorded it on the target. A banner that
 * only counts failures throws away the one detail that says what to do next —
 * a rejected Application reads differently from an unreachable Argo CD — so the
 * reasons are named per cluster. A cluster that failed without a reason is
 * still named.
 */
export function failedTargetReasons(targets: ApplicationDeployment[]) {
  return targets
    .filter((target) => target.status === 'failed')
    .map((target) => {
      const cluster =
        target.clusterName.trim() || target.argoApplication.trim() || 'unknown cluster'
      const reason = (target.message ?? '').trim().replace(/\.$/, '')
      return reason ? `${cluster}: ${reason}` : cluster
    })
    .join('; ')
}

/**
 * Public URLs the application answers on, read off the Services and Ingresses
 * Argo CD reports. A port list of only non-TCP entries falls back to 443,
 * and CIDRs or user@host forms are skipped rather than turned into links.
 */
export function endpointLinks(nodes: ResourceNode[]) {
  const endpoints = new Map<string, ApplicationEndpoint>()
  for (const node of nodes) {
    if (!node.exposure) continue
    const ports = (node.exposure.ports ?? [])
      .map((value) => {
        const match = value.match(/^(\d+)\/TCP$/i)
        return match ? Number(match[1]) : 0
      })
      .filter(Boolean)
    const networkPorts = ports.length > 0 ? ports : [443]

    for (const address of node.exposure.addresses) {
      const trimmed = address.trim()
      if (!trimmed || trimmed.includes('/') || trimmed.includes('@')) continue
      const host = trimmed.includes(':') && !trimmed.startsWith('[') ? `[${trimmed}]` : trimmed
      for (const port of networkPorts) {
        const scheme = port === 443 ? 'https' : 'http'
        const portSuffix =
          (scheme === 'https' && port === 443) || (scheme === 'http' && port === 80)
            ? ''
            : `:${port}`
        const url = `${scheme}://${host}${portSuffix}`
        endpoints.set(url, { label: url, url })
      }
    }
  }
  return [...endpoints.values()]
}

/** A GitHub link to the exact values file (and commit) this release deploys. */
export function valuesFileLink(record: ApplicationOnboarding) {
  const repositoryUrl = record.valuesRepositoryUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
  if (!repositoryUrl) return null
  const hasRegionValues = record.targets.some(
    (target) => target.hasRegionValues && target.region === record.region,
  )
  const path = hasRegionValues
    ? `${record.environment}/${record.region}/values.yaml`
    : 'values.yaml'
  const revision = record.valuesCommitSha.trim() || record.valuesRevision.trim() || 'HEAD'
  const encodedPath = path.split('/').map(encodeURIComponent).join('/')
  return {
    path,
    revision,
    url: `${repositoryUrl}/blob/${encodeURIComponent(revision)}/${encodedPath}`,
  }
}

/**
 * The selected release plus every sibling release of the same application
 * (same name, other environments and regions), in promotion order.
 */
export async function getApplicationReleases(id: string, signal?: AbortSignal) {
  const selected = await getApplicationOnboarding(id, signal)
  const releases: ApplicationOnboarding[] = []
  let page = 1
  while (true) {
    const response = await getApplicationOnboardings(
      { search: selected.name, page, pageSize: 200 },
      signal,
    )
    releases.push(...response.items)
    if (releases.length >= response.total || response.items.length === 0) break
    page += 1
  }

  const normalizedName = selected.name.trim().toLocaleLowerCase()
  const matching = releases.filter(
    (release) => release.name.trim().toLocaleLowerCase() === normalizedName,
  )
  if (!matching.some((release) => release.id === selected.id)) matching.push(selected)

  return matching.sort(
    (left, right) =>
      compareEnvironments(left.environment, right.environment) ||
      left.region.localeCompare(right.region) ||
      left.createdAt.localeCompare(right.createdAt),
  )
}
