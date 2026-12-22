import type { ApplicationOperation, ArgoAppStatus, KubeEvent, ValuesRevision } from '../../api/argo'
import type { ApplicationOnboarding } from '../../api/onboarding'
import { initiatorLabel, shortSha, valuesRevisionOf } from '../argo/operation-phases'
import { plural } from '../../lib/format'
import { statusMeta, statusWord, type Tone } from '../../lib/status'
import { syncLinkState } from '../../lib/sync-link'

export type TimelineEvent = {
  id: string
  at: string | null
  title: string
  detail?: string
  meta?: string
  tone: Tone
  href?: string
  hrefLabel?: string
  /**
   * For something that happens once per cluster: its title without the
   * cluster, e.g. "Deployed to", so the same event on several can be one line.
   */
  perCluster?: { title: string; clusterName: string }
  /** The events a merged line stands for, one per cluster. */
  parts?: TimelineEvent[]
}

export type TimelineSources = {
  operations?: ApplicationOperation[]
  commits?: ValuesRevision[]
  statuses?: Record<string, ArgoAppStatus | undefined>
  /** Warning events per target ID. */
  warnings?: Record<string, KubeEvent[]>
}

/**
 * The record's own timestamps, which are all there is without the console
 * endpoints. Nothing is given an invented time: the values commit rides along
 * as the detail of the update it belongs to, and a rollout that has not
 * completed has no entry.
 */
function recordEvents(record: ApplicationOnboarding): TimelineEvent[] {
  const events: TimelineEvent[] = [
    {
      id: 'onboarded',
      at: record.createdAt,
      title: 'Onboarded',
      detail: `${record.environment}-${record.region}, in ${record.namespace}`,
      tone: 'idle',
    },
  ]

  if (record.updatedAt && record.updatedAt !== record.createdAt) {
    const revision = record.valuesCommitSha || record.valuesRevision
    events.push({
      id: 'updated',
      at: record.updatedAt,
      title: 'Configuration updated',
      detail: `${record.chartName} ${record.chartRevision}`,
      meta: revision ? `values ${revision.slice(0, 12)}` : undefined,
      tone: 'idle',
    })
  }

  for (const target of record.targets) {
    events.push({
      id: `target-${target.id}`,
      at: target.updatedAt,
      title: `${statusWord('lifecycle', target.status)} on ${target.clusterName}`,
      detail: target.message || syncLinkState(target.syncStatus, target.healthStatus).all,
      perCluster: {
        title: `${statusWord('lifecycle', target.status)} on`,
        clusterName: target.clusterName,
      },
      tone: statusMeta('lifecycle', target.status).tone,
      href: target.argoApplicationUrl,
      hrefLabel: 'Argo CD',
    })
  }

  if (record.completedAt) {
    events.push({
      id: 'completed',
      at: record.completedAt,
      title: 'Rollout completed',
      detail: 'Every deployment target reached its desired state.',
      tone: 'ok',
    })
  }
  return events
}

function operationEvent(
  operation: ApplicationOperation,
  clusterNames: Map<string, string>,
): TimelineEvent {
  const params = operation.params
  const cluster = operation.targetId ? clusterNames.get(operation.targetId) : undefined
  const targetIds = Array.isArray(params.targetIds) ? (params.targetIds as string[]) : []
  const scope =
    targetIds.length > 0
      ? targetIds.map((id) => clusterNames.get(id) ?? id).join(', ')
      : 'every target'
  const flags = [
    params.prune === false ? 'no prune' : params.prune ? 'prune' : '',
    params.force ? 'force' : '',
    params.applyOutOfSyncOnly ? 'out-of-sync only' : '',
  ]
    .filter(Boolean)
    .join(', ')

  const described: Record<ApplicationOperation['kind'], Pick<TimelineEvent, 'title' | 'detail'>> = {
    sync: {
      title: 'Sync requested',
      detail: [scope, flags].filter(Boolean).join(', '),
    },
    'dry-run': { title: 'Dry run requested', detail: scope },
    rollback: {
      title: `Values rolled back to ${shortSha(String(params.commitSha ?? ''))}`,
      detail: params.valuesCommitSha
        ? `New commit ${shortSha(String(params.valuesCommitSha))}`
        : undefined,
    },
    terminate: { title: `Sync terminated${cluster ? ` on ${cluster}` : ''}` },
    scale: {
      title:
        typeof params.replicas === 'number'
          ? `Scaled to ${plural(params.replicas, 'pod')}`
          : 'Scaled',
    },
    offboard: { title: 'Offboard requested' },
  }
  const entry = described[operation.kind] ?? { title: operation.kind }
  const failed = operation.result === 'failed'
  return {
    id: `operation-${operation.id}`,
    at: operation.createdAt,
    title: failed ? `${entry.title} (rejected)` : entry.title,
    detail: entry.detail,
    meta: 'via KubeOps',
    tone: failed ? 'err' : 'info',
  }
}

/**
 * One line for what happened on several clusters at once: the same title and
 * detail (which carries the revision) within the same minute.
 */
export function mergeClusters(events: TimelineEvent[]): TimelineEvent[] {
  const groups = new Map<string, TimelineEvent[]>()
  for (const event of events) {
    const key =
      event.perCluster && event.at
        ? [event.perCluster.title, event.detail, event.at.slice(0, 16)].join('|')
        : event.id
    groups.set(key, [...(groups.get(key) ?? []), event])
  }
  return [...groups.values()].map((parts) => {
    const [first] = parts
    const clusters = new Set(parts.map((part) => part.perCluster?.clusterName))
    if (!first.perCluster || clusters.size < 2) return first
    const { meta, ...shared } = first
    return {
      ...shared,
      id: `${first.id}-merged`,
      title: `${first.perCluster.title} ${plural(clusters.size, 'cluster')}`,
      meta: parts.every((part) => part.meta === meta) ? meta : undefined,
      href: undefined,
      parts,
    }
  })
}

/** Every dated thing known about this release, newest first. */
export function buildTimeline(
  record: ApplicationOnboarding,
  sources: TimelineSources = {},
): TimelineEvent[] {
  const clusterNames = new Map(record.targets.map((target) => [target.id, target.clusterName]))
  const events = recordEvents(record)

  for (const operation of sources.operations ?? []) {
    events.push(operationEvent(operation, clusterNames))
  }

  for (const commit of sources.commits ?? []) {
    events.push({
      id: `commit-${commit.sha}`,
      at: commit.committedAt,
      title: commit.message || 'Values commit',
      meta: `${shortSha(commit.sha)} by ${commit.author || 'an unknown author'}`,
      tone: 'idle',
      href: commit.url,
      hrefLabel: 'GitHub',
    })
  }

  for (const target of record.targets) {
    const history = sources.statuses?.[target.id]?.history ?? []
    for (const entry of history) {
      const values = valuesRevisionOf(entry.revisions)
      events.push({
        id: `deploy-${target.id}-${entry.id}`,
        at: entry.deployedAt ?? entry.deployStartedAt,
        title: `Deployed to ${target.clusterName}`,
        perCluster: { title: 'Deployed to', clusterName: target.clusterName },
        detail: [
          values ? `values ${shortSha(values)}` : '',
          entry.revisions.length > 1 ? `chart ${entry.revisions[0]}` : '',
        ]
          .filter(Boolean)
          .join(', '),
        meta: initiatorLabel(entry.initiatedBy),
        tone: 'ok',
      })
    }
    for (const [index, event] of (sources.warnings?.[target.id] ?? []).entries()) {
      events.push({
        id: `warning-${target.id}-${index}`,
        at: event.lastSeen ?? event.firstSeen,
        title: `${event.reason} on ${target.clusterName}`,
        perCluster: { title: `${event.reason} on`, clusterName: target.clusterName },
        detail: event.message,
        meta: event.count > 1 ? plural(event.count, 'time') : undefined,
        tone: 'warn',
      })
    }
  }

  const known = (event: TimelineEvent) => event.at ?? ''
  return mergeClusters(events.sort((left, right) => known(right).localeCompare(known(left))))
}
