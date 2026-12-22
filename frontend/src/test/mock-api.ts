import { vi } from 'vitest'
import type {
  ApplicationOperation,
  ArgoAppStatus,
  ArgoOperation,
  KubeEvent,
  ValuesRevision,
} from '../api/argo'
import type { CloudSource, Cluster, SyncRun } from '../api/inventory'
import type { Overview } from '../api/overview'
import { defaultAutoSyncIntervalMs } from '../hooks/useAutoSync'
import { staleAfterMs } from '../lib/providers'
import type {
  ApplicationDeployment,
  ApplicationOnboarding,
  OnboardingStatus,
  ResourceNode,
  ResourceRef,
} from '../api/onboarding'

export const timestamp = new Date().toISOString()

export function buildTarget(overrides: Partial<ApplicationDeployment> = {}): ApplicationDeployment {
  return {
    id: 'target-1',
    onboardingId: 'onboarding-1',
    clusterId: 'cluster-1',
    clusterName: 'prod-us-east',
    region: 'us-east-1',
    sourceId: 'aws-platform',
    providerResourceId: 'arn:aws:eks:us-east-1:123:cluster/prod',
    argoApplication: 'payments-api',
    hasRegionValues: false,
    argoApplicationUrl: 'https://argo.example.test/applications/payments-api',
    argoUsername: 'kubeops',
    status: 'progressing',
    syncStatus: 'OutOfSync',
    healthStatus: 'Progressing',
    createdAt: timestamp,
    updatedAt: timestamp,
    completedAt: null,
    ...overrides,
  }
}

export function buildApplication(
  overrides: Partial<ApplicationOnboarding> = {},
): ApplicationOnboarding {
  return {
    id: 'onboarding-1',
    name: 'payments-api',
    namespace: 'payments',
    environment: 'prod',
    region: 'us-east-1',
    chartRepoUrl: 'https://charts.example.test',
    chartName: 'global-app',
    chartRevision: '1.2.3',
    image: 'registry.example.test/payments-api:2.4.1',
    valuesDigest: 'sha256:test',
    valuesRepositoryUrl: 'https://github.com/GitOpsHub/payments-api',
    valuesRepositoryCloneUrl: 'https://github.com/GitOpsHub/payments-api.git',
    valuesRepositoryName: 'payments-api',
    valuesRevision: 'main',
    valuesCommitSha: 'commit-1',
    status: 'progressing',
    targets: [buildTarget()],
    createdAt: timestamp,
    updatedAt: timestamp,
    completedAt: null,
    ...overrides,
  }
}

export type MockState = {
  applications: ApplicationOnboarding[]
  argoAccessStatus: number
  clusterStatus: string
  resources: ResourceNode[]
  manifest: string
  desiredManifest: string
  /** Upper bound of the one node pool; null when the provider sets none. */
  poolMaxCount: number | null
  /** Refs the UI asked to delete, in order. */
  deletedResources: ResourceRef[]
  scaledReplicas: number | null
  /** Inventory the cluster, source, and sync-run routes serve. */
  clusters: Cluster[]
  sources: CloudSource[]
  syncRuns: SyncRun[]
  /** Source IDs a manual sync was requested for, in order. */
  syncedSources: string[]
  /** Makes `POST /cloud-sources/:id/sync` fail with this message. */
  syncError: string | null
  /** How many times the shell asked for an automatic refresh. */
  autoSyncCalls: number
  // Argo console. Statuses are keyed by target ID; a target without one
  // reports its record's sync and health with no operation.
  argoStatuses: Record<string, ArgoAppStatus>
  targetEvents: Record<string, KubeEvent[]>
  /** Commits for the values file; `revisionsStatus` other than 200 fails the list. */
  revisions: ValuesRevision[]
  revisionsStatus: number
  /** Values file content by commit SHA. */
  revisionValues: Record<string, string>
  /** Redacted keys the server reports for a commit's values; none by default. */
  revisionRedactedKeys: Record<string, string[]>
  operations: ApplicationOperation[]
  consoleMutations: boolean
  /** Each sync request's parsed body, or null when it was sent without one. */
  syncRequests: (Record<string, unknown> | null)[]
  terminatedTargets: string[]
  rollbacks: string[]
  /** When set, a rollback answers with this status and body instead of succeeding. */
  rollbackFailure: { status: number; body: Record<string, unknown> } | null
}

export function buildResource(overrides: Partial<ResourceNode> = {}): ResourceNode {
  return {
    group: 'apps',
    version: 'v1',
    kind: 'Deployment',
    namespace: 'payments',
    name: 'payments-api',
    uid: 'uid-deployment',
    parentUid: '',
    healthStatus: 'Healthy',
    syncStatus: 'Synced',
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

/**
 * Installs a fetch stub covering every endpoint the UI touches. The returned state is
 * mutable so a test can change what the API reports between polls.
 */
export function mockAPI(initial: Partial<MockState> = {}) {
  const state: MockState = {
    applications: initial.applications ?? [],
    argoAccessStatus: initial.argoAccessStatus ?? 200,
    clusterStatus: initial.clusterStatus ?? 'active',
    resources: initial.resources ?? [],
    manifest: initial.manifest ?? '{"kind":"Deployment"}',
    desiredManifest: initial.desiredManifest ?? initial.manifest ?? '{"kind":"Deployment"}',
    poolMaxCount: initial.poolMaxCount === undefined ? 10 : initial.poolMaxCount,
    deletedResources: [],
    scaledReplicas: initial.scaledReplicas ?? null,
    clusters: initial.clusters ?? [buildCluster(initial.clusterStatus ?? 'active')],
    sources: initial.sources ?? defaultSources(),
    syncRuns: initial.syncRuns ?? [buildSyncRun()],
    syncedSources: [],
    syncError: initial.syncError ?? null,
    autoSyncCalls: 0,
    argoStatuses: initial.argoStatuses ?? {},
    targetEvents: initial.targetEvents ?? {},
    revisions: initial.revisions ?? [],
    revisionsStatus: initial.revisionsStatus ?? 200,
    revisionValues: initial.revisionValues ?? {},
    revisionRedactedKeys: initial.revisionRedactedKeys ?? {},
    operations: initial.operations ?? [],
    consoleMutations: initial.consoleMutations ?? true,
    syncRequests: [],
    terminatedTargets: [],
    rollbacks: [],
    rollbackFailure: initial.rollbackFailure ?? null,
  }

  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (request, init) => {
    const url = new URL(String(request), 'http://localhost')
    const path = url.pathname.replace(/^\/api/, '')
    const query = url.searchParams

    const resourceRoute = path.match(
      /^\/application-onboardings\/([^/]+)\/targets\/([^/]+)\/resources(\/manifest)?$/,
    )
    // Log viewer: the stream (at its current path and the old alias) and the
    // container list it picks from. Two lines, then the stream closes.
    if (/\/targets\/[^/]+\/(resources\/)?logs$/.test(path)) {
      return new Response(
        [
          JSON.stringify({
            timestamp: '2026-08-04T12:00:00Z',
            podName: query.get('name'),
            content: 'server started on :8080',
          }),
          JSON.stringify({
            timestamp: '2026-08-04T12:00:01Z',
            podName: query.get('name'),
            content: 'GET /health 200',
          }),
        ].join('\n') + '\n',
        { headers: { 'Content-Type': 'application/x-ndjson' } },
      )
    }
    if (path.endsWith('/resources/containers')) {
      const kind = (query.get('kind') ?? '').toLowerCase()
      const loggable = ['pod', 'deployment', 'statefulset', 'daemonset', 'replicaset', 'job']
      return Response.json({
        items: loggable.includes(kind)
          ? [{ name: 'app', image: 'registry.example.test/payments-api:2.4.1', init: false }]
          : [],
      })
    }
    if (resourceRoute) {
      const [, , , manifestSuffix] = resourceRoute
      if (init?.method === 'DELETE') {
        state.deletedResources.push({
          group: query.get('group') ?? '',
          version: query.get('version') ?? '',
          kind: query.get('kind') ?? '',
          namespace: query.get('namespace') ?? '',
          name: query.get('name') ?? '',
        })
        state.resources = state.resources.filter((item) => item.name !== query.get('name'))
        return new Response(null, { status: 204 })
      }
      if (manifestSuffix) {
        return Response.json({
          manifest: state.manifest,
          desiredManifest: state.desiredManifest,
        })
      }
      return Response.json({ items: state.resources })
    }

    if (path === '/application-onboardings' && init?.method === 'POST') {
      const submitted = JSON.parse(String(init.body)) as {
        name: string
        namespace: string
        environment: string
        region: string
        clusterIds: string[]
      }
      const deploymentScope = `${submitted.environment}-${submitted.region}`
      const deploymentName = `${submitted.name}-${deploymentScope}`
      const created = buildApplication({
        id: 'onboarding-created',
        name: submitted.name,
        namespace: `${submitted.namespace}-${deploymentScope}`,
        environment: submitted.environment,
        region: submitted.region,
        valuesRepositoryUrl: `https://github.com/GitOpsHub/${submitted.name}`,
        valuesRepositoryName: submitted.name,
        targets: [
          buildTarget({
            onboardingId: 'onboarding-created',
            clusterId: submitted.clusterIds[0],
            argoApplication: deploymentName,
            argoApplicationUrl: `https://argo.example.test/applications/${deploymentName}`,
          }),
        ],
      })
      state.applications = [created, ...state.applications]
      return Response.json(created, { status: 201 })
    }

    if (path === '/application-onboardings/defaults') {
      return Response.json({
        chartRepoUrl: 'ghcr.io/gitopshub/charts',
        chartName: 'kubeops',
        chartRevision: '0.0.1',
        valuesYaml: 'replicaCount: 2\nimage:\n  repository: nginx\n',
        valuesRepositoryBaseUrl: 'https://github.com/GitOpsHub',
        valuesRevision: 'main',
        environments: ['dev', 'qa', 'prod'],
        regions: ['us-east-1', 'us-east-2'],
        capabilities: { consoleMutations: state.consoleMutations },
      })
    }

    if (path === '/application-onboardings') {
      const search = (query.get('search') ?? '').toLowerCase()
      const status = query.get('status') as OnboardingStatus | null
      const page = Number(query.get('page') ?? '1')
      const pageSize = Number(query.get('pageSize') ?? '20')
      const matched = state.applications.filter((item) => {
        // Mirrors the backend: offboarded applications leave the default listing but
        // are still reachable by selecting that status explicitly.
        if (status ? item.status !== status : item.status === 'offboarded') return false
        if (!search) return true
        return (
          item.name.toLowerCase().includes(search) || item.namespace.toLowerCase().includes(search)
        )
      })
      return Response.json({
        items: matched.slice((page - 1) * pageSize, page * pageSize),
        total: matched.length,
        page,
        pageSize,
      })
    }

    // Argo console: per-target status, events, and terminate; per-release
    // values history, rollback, and the operations audit. Mirrors the
    // backend's contract closely enough for the UI's branches (409, 422).
    const consoleTargetMatch = path.match(
      /^\/application-onboardings\/([^/]+)\/targets\/([^/]+)\/(argo|events|operation)$/,
    )
    if (consoleTargetMatch) {
      const [, , rawTargetId, endpoint] = consoleTargetMatch
      const targetId = decodeURIComponent(rawTargetId)
      const target = state.applications
        .flatMap((item) => item.targets)
        .find((item) => item.id === targetId)
      if (!target) return Response.json({ error: 'deployment target not found' }, { status: 404 })
      if (endpoint === 'argo') {
        return Response.json(state.argoStatuses[targetId] ?? buildArgoStatus(target))
      }
      if (endpoint === 'events') {
        const uid = query.get('uid')
        const kind = query.get('kind')
        const name = query.get('name')
        return Response.json({
          items: (state.targetEvents[targetId] ?? []).filter(
            (event) =>
              (!uid || event.object.uid === uid) &&
              (!kind || event.object.kind === kind) &&
              (!name || event.object.name === name),
          ),
        })
      }
      if (init?.method === 'DELETE') {
        if (!state.consoleMutations) {
          return Response.json({ error: 'console mutations are disabled' }, { status: 403 })
        }
        const running = state.argoStatuses[targetId]?.operation
        if (!running || !['Running', 'Terminating'].includes(running.phase)) {
          return Response.json({ error: 'no sync operation is in progress' }, { status: 409 })
        }
        state.terminatedTargets.push(targetId)
        running.phase = 'Terminating'
        return new Response(null, { status: 204 })
      }
    }
    const consoleReleaseMatch = path.match(
      /^\/application-onboardings\/([^/]+)\/(revisions|rollback|operations)(?:\/([^/]+)\/values)?$/,
    )
    if (consoleReleaseMatch) {
      const [, rawId, endpoint, sha] = consoleReleaseMatch
      const found = state.applications.find((item) => item.id === decodeURIComponent(rawId))
      if (endpoint === 'operations') {
        return Response.json({ items: found ? state.operations : [] })
      }
      if (!found)
        return Response.json({ error: 'application onboarding not found' }, { status: 404 })
      if (state.revisionsStatus !== 200) {
        return Response.json(
          { error: 'the values repository is not configured' },
          { status: state.revisionsStatus },
        )
      }
      const valuesPath = `${found.environment}/${found.region}/values.yaml`
      if (endpoint === 'revisions' && sha) {
        const valuesYaml = state.revisionValues[sha]
        if (valuesYaml === undefined) {
          return Response.json({ error: 'no values file at that commit' }, { status: 404 })
        }
        return Response.json({
          sha,
          path: valuesPath,
          valuesYaml,
          redactedKeys: state.revisionRedactedKeys[sha] ?? [],
        })
      }
      if (endpoint === 'revisions') {
        return Response.json({ path: valuesPath, branch: 'main', items: state.revisions })
      }
      if (init?.method === 'POST') {
        if (!state.consoleMutations) {
          return Response.json({ error: 'console mutations are disabled' }, { status: 403 })
        }
        const { commitSha } = JSON.parse(String(init.body)) as { commitSha: string }
        state.rollbacks.push(commitSha)
        if (state.rollbackFailure) {
          return Response.json(state.rollbackFailure.body, {
            status: state.rollbackFailure.status,
          })
        }
        found.valuesCommitSha = `rollback-of-${commitSha}`
        found.status = 'progressing'
        return Response.json(found)
      }
    }

    const applicationScaleMatch = path.match(/^\/application-onboardings\/([^/]+)\/scale$/)
    if (applicationScaleMatch && init?.method === 'POST') {
      const id = decodeURIComponent(applicationScaleMatch[1])
      const found = state.applications.find((item) => item.id === id)
      if (!found) {
        return Response.json({ error: 'application onboarding not found' }, { status: 404 })
      }
      const body = JSON.parse(String(init.body)) as { replicas: number }
      state.scaledReplicas = body.replicas
      found.status = 'progressing'
      found.targets = found.targets.map((target) => ({
        ...target,
        status: 'progressing',
        syncStatus: 'OutOfSync',
        healthStatus: 'Progressing',
      }))
      return Response.json(found)
    }

    const lifecycleMatch = path.match(/^\/application-onboardings\/([^/]+)\/(sync|offboard)$/)
    if (lifecycleMatch && init?.method === 'POST') {
      const id = decodeURIComponent(lifecycleMatch[1])
      const found = state.applications.find((item) => item.id === id)
      if (!found) {
        return Response.json({ error: 'application onboarding not found' }, { status: 404 })
      }
      const offboard = lifecycleMatch[2] === 'offboard'
      if (!offboard) {
        // Sync takes an optional options body; a dry run changes nothing.
        const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
        state.syncRequests.push(body)
        if (body?.dryRun) return Response.json(found)
      }
      found.status = offboard ? 'offboarded' : 'progressing'
      found.targets = found.targets.map((target) => ({
        ...target,
        status: offboard ? 'offboarded' : 'progressing',
        syncStatus: offboard ? 'Unknown' : 'OutOfSync',
        healthStatus: offboard ? 'Missing' : 'Progressing',
        message: offboard ? 'Removed from the cluster; GitHub values were preserved' : '',
      }))
      return Response.json(found)
    }

    if (path.startsWith('/application-onboardings/')) {
      const id = decodeURIComponent(path.slice('/application-onboardings/'.length))
      const found = state.applications.find((item) => item.id === id)
      if (!found) {
        return Response.json({ error: 'application onboarding not found' }, { status: 404 })
      }
      return Response.json(found)
    }

    if (path === '/clusters/cluster-1/node-pools/workers/scale') {
      return Response.json(
        {
          nodePoolId: 'workers',
          desiredCount: 5,
          status: 'accepted',
          providerOperationId: 'update-1',
        },
        { status: 202 },
      )
    }

    if (path === '/clusters/cluster-1/argo-access') {
      if (state.argoAccessStatus !== 200) {
        return Response.json(
          { error: 'Argo CD access is not configured for this cluster' },
          { status: state.argoAccessStatus },
        )
      }
      return Response.json({
        url: 'http://localhost:8080/argo/target-id/applications',
      })
    }

    if (path === '/clusters/cluster-1/details') {
      return Response.json({
        cluster: buildCluster(state.clusterStatus),
        capability: { canScaleNodes: true },
        nodePools: [
          {
            id: 'workers',
            name: 'workers',
            desiredCount: 3,
            minCount: 1,
            maxCount: state.poolMaxCount,
            autoscaling: 'unknown',
            status: 'active',
            machineType: 'm6i.large',
            zones: [],
            scalable: true,
          },
        ],
        networking: {
          provider: 'aws',
          endpointAccess: 'private',
          aws: {
            vpcId: 'vpc-123',
            subnetIds: ['subnet-a', 'subnet-b'],
            clusterSecurityGroupId: 'sg-cluster',
            additionalSecurityGroupIds: [],
            publicAccessCidrs: [],
            ipFamily: 'ipv4',
            serviceIpv4Cidr: '10.100.0.0/16',
          },
        },
      })
    }

    if (path === '/clusters') {
      const page = Number(query.get('page') ?? '1')
      const pageSize = Number(query.get('pageSize') ?? '25')
      const provider = query.get('provider')
      const search = (query.get('search') ?? '').toLowerCase()
      // Source, status, removed, and sort mirror the API's filter and
      // whitelisted ORDER BY (NULLs last, id as the tiebreak).
      const source = query.get('source')
      const status = query.get('status')
      const includeRemoved = query.get('includeRemoved') === 'true'
      const sort = query.get('sort') as keyof typeof clusterSortKeys | null
      const descending = query.get('order') === 'desc'
      const matched = state.clusters.filter(
        (item) =>
          (!provider || item.provider === provider) &&
          (!search || item.name.toLowerCase().includes(search)) &&
          (!source || item.sourceId === source) &&
          (!status || item.status === status) &&
          (includeRemoved || !item.removedAt),
      )
      if (sort && clusterSortKeys[sort]) {
        const value = clusterSortKeys[sort]
        matched.sort((left, right) => {
          const a = value(left)
          const b = value(right)
          if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
          const order = a < b ? -1 : a > b ? 1 : left.id.localeCompare(right.id)
          return descending ? -order : order
        })
      }
      return Response.json({
        items: matched
          .slice((page - 1) * pageSize, page * pageSize)
          .map((item) =>
            item.id === 'cluster-1' ? { ...item, status: state.clusterStatus } : item,
          ),
        total: matched.length,
        page,
        pageSize,
      })
    }

    if (path === '/cloud-sources') {
      return Response.json({ items: state.sources })
    }

    if (path === '/sync-runs') {
      const sourceId = query.get('sourceId')
      const limit = Number(query.get('limit') ?? '50')
      return Response.json({
        items: state.syncRuns
          .filter((run) => !sourceId || run.sourceId === sourceId)
          .slice(0, limit),
      })
    }

    // GET /overview — derived from the same mock state the list routes serve,
    // following the backend's rules (store/overview.go), so a test that changes
    // applications, sources, or runs sees the dashboard change with them.
    if (path === '/overview') {
      return Response.json(buildOverview(state))
    }

    if (path === '/cloud-sources/refresh' && init?.method === 'POST') {
      state.autoSyncCalls += 1
      return Response.json({ items: [], intervalSeconds: 300 })
    }

    const sourceSyncMatch = path.match(/^\/cloud-sources\/([^/]+)\/sync$/)
    if (sourceSyncMatch && init?.method === 'POST') {
      const sourceId = decodeURIComponent(sourceSyncMatch[1])
      if (state.syncError) return Response.json({ error: state.syncError }, { status: 409 })
      state.syncedSources.push(sourceId)
      const source = state.sources.find((item) => item.id === sourceId)
      const run = buildSyncRun({
        id: `run-${state.syncRuns.length + 1}`,
        sourceId,
        sourceName: source?.name ?? sourceId,
        trigger: 'manual',
        status: 'queued',
      })
      state.syncRuns = [run, ...state.syncRuns]
      return Response.json(run, { status: 202 })
    }

    return Response.json({ error: 'not found' }, { status: 404 })
  })

  return { fetchMock, state }
}

const clusterSortKeys: Record<string, (cluster: Cluster) => string | number | null> = {
  name: (cluster) => cluster.name,
  provider: (cluster) => cluster.provider,
  status: (cluster) => cluster.status,
  version: (cluster) => cluster.kubernetesVersion || null,
  nodes: (cluster) => cluster.nodeCount,
  lastSeen: (cluster) => cluster.lastSeenAt,
}

/** A target's Argo CD state as `GET …/targets/:id/argo` reports it. */
export function buildArgoStatus(
  target: Pick<ApplicationDeployment, 'syncStatus' | 'healthStatus'> = buildTarget(),
  overrides: Partial<ArgoAppStatus> = {},
): ArgoAppStatus {
  return {
    sync: { status: target.syncStatus, revisions: ['1.2.3', 'commit-1'] },
    health: { status: target.healthStatus },
    operation: null,
    history: [],
    conditions: [],
    images: [],
    reconciledAt: timestamp,
    ...overrides,
  }
}

export function buildOperation(overrides: Partial<ArgoOperation> = {}): ArgoOperation {
  return {
    phase: 'Running',
    message: 'waiting for completion of hook batch/Job/migrate',
    startedAt: timestamp,
    finishedAt: null,
    retryCount: 0,
    initiatedBy: { username: 'kubeops', automated: false },
    dryRun: false,
    prune: true,
    revisions: ['1.2.3', 'abc1234def5678'],
    resources: [],
    ...overrides,
  }
}

export function buildEvent(overrides: Partial<KubeEvent> = {}): KubeEvent {
  return {
    type: 'Normal',
    reason: 'Scheduled',
    message: 'Successfully assigned payments/payments-api-abc to node-1',
    count: 1,
    firstSeen: timestamp,
    lastSeen: timestamp,
    object: { kind: 'Pod', name: 'payments-api-abc', namespace: 'payments', uid: 'uid-pod' },
    ...overrides,
  }
}

export function buildRevision(overrides: Partial<ValuesRevision> = {}): ValuesRevision {
  return {
    sha: 'abc1234def5678',
    message: 'Scale payments-api to 3 pods',
    author: 'kubeops',
    committedAt: timestamp,
    url: 'https://github.com/GitOpsHub/payments-api/commit/abc1234def5678',
    current: false,
    ...overrides,
  }
}

export function buildSyncRun(overrides: Partial<SyncRun> = {}): SyncRun {
  return {
    id: 'run-1',
    sourceId: 'aws-platform',
    sourceName: 'AWS Platform',
    provider: 'aws',
    trigger: 'scheduled',
    status: 'succeeded',
    discoveredCount: 1,
    changedCount: 0,
    removedCount: 0,
    queuedAt: timestamp,
    startedAt: timestamp,
    completedAt: timestamp,
    ...overrides,
  }
}

export function buildSource(overrides: Partial<CloudSource> = {}): CloudSource {
  return {
    id: 'aws-platform',
    provider: 'aws',
    name: 'AWS Platform',
    scopeId: '123',
    regions: ['us-east-1'],
    enabled: true,
    clusterCount: 1,
    lastSyncStatus: 'succeeded',
    lastSyncAt: timestamp,
    ...overrides,
  }
}

function defaultSources(): CloudSource[] {
  return [
    buildSource(),
    buildSource({
      id: 'gcp-platform',
      provider: 'gcp',
      name: 'Google Cloud Platform',
      scopeId: 'platform-project',
      regions: ['-'],
      clusterCount: 2,
    }),
    buildSource({
      id: 'azure-platform',
      provider: 'azure',
      name: 'Azure Platform',
      scopeId: 'subscription',
      regions: ['*'],
      clusterCount: 3,
    }),
  ]
}

export function buildCluster(status = 'active', overrides: Partial<Cluster> = {}): Cluster {
  return {
    id: 'cluster-1',
    sourceId: 'aws-platform',
    sourceName: 'AWS Platform',
    provider: 'aws',
    providerResourceId: 'arn:aws:eks:us-east-1:123:cluster/prod',
    name: 'prod-us-east',
    location: 'us-east-1',
    kubernetesVersion: '1.34',
    status,
    endpointAccess: 'private',
    nodeCount: 12,
    metadata: { platformVersion: 'eks.8' },
    firstSeenAt: timestamp,
    lastSeenAt: timestamp,
    updatedAt: timestamp,
    removedAt: null,
    ...overrides,
  }
}

/**
 * The `/overview` payload for a mock state. Provider counts come from the
 * sources' `clusterCount`, as the Clusters page's provider buttons do, because
 * the mock cluster list is only a sample of the fleet those counts describe.
 */
export function buildOverview(state: MockState, now = Date.now()): Overview {
  const day = 24 * 60 * 60 * 1000
  const dates = Array.from({ length: 14 }, (_, index) =>
    new Date(now - (13 - index) * day).toISOString().slice(0, 10),
  )
  const enabledSources = state.sources.filter((source) => source.enabled)
  const byProvider: Record<string, number> = {}
  for (const source of enabledSources) {
    byProvider[source.provider] = (byProvider[source.provider] ?? 0) + source.clusterCount
  }
  const clusterTotal = Object.values(byProvider).reduce((sum, count) => sum + count, 0)
  const clusters = state.clusters
    .filter((cluster) => !cluster.removedAt)
    .map((cluster) =>
      cluster.id === 'cluster-1' ? { ...cluster, status: state.clusterStatus } : cluster,
    )
  const byStatus: Record<string, number> = {}
  for (const cluster of clusters) {
    const status = cluster.status.toLowerCase()
    byStatus[status] = (byStatus[status] ?? 0) + 1
  }

  const applications = state.applications.filter((item) => item.status !== 'offboarded')
  const appStatus: Record<string, number> = {}
  const byHealth: Record<string, number> = {}
  const bySync: Record<string, number> = {}
  let targetTotal = 0
  for (const application of applications) {
    appStatus[application.status] = (appStatus[application.status] ?? 0) + 1
    for (const target of application.targets.filter((item) => item.status !== 'offboarded')) {
      targetTotal += 1
      byHealth[target.healthStatus] = (byHealth[target.healthStatus] ?? 0) + 1
      bySync[target.syncStatus] = (bySync[target.syncStatus] ?? 0) + 1
    }
  }

  const completedWithin = (run: SyncRun, ms: number) =>
    run.completedAt !== null && now - new Date(run.completedAt).getTime() <= ms
  const durations = (runs: SyncRun[]) =>
    runs
      .filter((run) => run.status === 'succeeded' && run.startedAt && run.completedAt)
      .map((run) => new Date(run.completedAt!).getTime() - new Date(run.startedAt!).getTime())
      .sort((left, right) => left - right)
  const percentile = (sorted: number[], p: number) =>
    sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))] : null
  const series14d = dates.map((date) => {
    const runs = state.syncRuns.filter((run) => run.completedAt?.slice(0, 10) === date)
    const sorted = durations(runs)
    return {
      date,
      succeeded: runs.filter((run) => run.status === 'succeeded').length,
      failed: runs.filter((run) => run.status === 'failed').length,
      p50Ms: percentile(sorted, 0.5),
      p95Ms: percentile(sorted, 0.95),
    }
  })

  type Ranked = { severity: number; item: Overview['attention'][number] }
  const ranked: Ranked[] = [
    ...applications
      .filter((item) => item.status === 'failed' || item.status === 'partial')
      .map((item) => ({
        severity: item.status === 'failed' ? 0 : 1,
        item: {
          kind: 'application' as const,
          id: item.id,
          name: item.name,
          status: item.status,
          message: item.targets.find((target) => target.status === 'failed' && target.message)
            ?.message,
          href: `/applications/${encodeURIComponent(item.id)}`,
        },
      })),
    ...clusters
      .filter((cluster) => ['failed', 'error', 'degraded'].includes(cluster.status))
      .map((cluster) => ({
        severity: cluster.status === 'degraded' ? 1 : 0,
        item: {
          kind: 'cluster' as const,
          id: cluster.id,
          name: cluster.name,
          status: cluster.status,
          message: `The provider reports this cluster as ${cluster.status}`,
          href: `/clusters?${new URLSearchParams({ source: cluster.sourceId, status: cluster.status, search: cluster.name })}`,
        },
      })),
    ...enabledSources
      .filter(
        (source) =>
          source.lastSyncStatus === 'failed' ||
          (source.lastSyncAt !== null &&
            now - new Date(source.lastSyncAt).getTime() > staleAfterMs(defaultAutoSyncIntervalMs)),
      )
      .map((source) => ({
        severity: source.lastSyncStatus === 'failed' ? 0 : 2,
        item: {
          kind: 'source' as const,
          id: source.id,
          name: source.name,
          status: source.lastSyncStatus === 'failed' ? 'failed' : 'stale',
          message:
            source.lastSyncStatus === 'failed'
              ? source.lastSyncError
              : 'No successful sync in the last 11 minutes',
          href: `/sources?source=${encodeURIComponent(source.id)}`,
        },
      })),
  ]
  const kindOrder = { application: 0, cluster: 1, source: 2 }
  ranked.sort(
    (left, right) =>
      left.severity - right.severity ||
      kindOrder[left.item.kind] - kindOrder[right.item.kind] ||
      left.item.name.localeCompare(right.item.name),
  )

  return {
    generatedAt: new Date(now).toISOString(),
    clusters: {
      total: clusterTotal,
      byProvider,
      byStatus,
      series14d: dates.map((date) => ({ date, total: clusterTotal })),
    },
    applications: {
      total: applications.length,
      byStatus: appStatus,
      targets: { total: targetTotal, byHealth, bySync },
    },
    syncRuns: {
      last24h: {
        succeeded: state.syncRuns.filter(
          (run) => run.status === 'succeeded' && completedWithin(run, day),
        ).length,
        failed: state.syncRuns.filter((run) => run.status === 'failed' && completedWithin(run, day))
          .length,
        running: state.syncRuns.filter((run) => run.status === 'queued' || run.status === 'running')
          .length,
      },
      series14d,
      recent: state.syncRuns.slice(0, 10),
    },
    attention: ranked.slice(0, 20).map((entry) => entry.item),
  }
}
