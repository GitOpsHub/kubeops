import { request } from './client'

export type Provider = 'aws' | 'gcp' | 'azure'

export type Cluster = {
  id: string
  sourceId: string
  sourceName: string
  provider: Provider
  providerResourceId: string
  name: string
  location: string
  kubernetesVersion: string
  status: string
  endpointAccess: 'public' | 'private' | 'both' | 'unknown'
  nodeCount: number | null
  metadata: Record<string, unknown>
  firstSeenAt: string
  lastSeenAt: string
  updatedAt: string
  removedAt: string | null
}

export type CloudSource = {
  id: string
  provider: Provider
  name: string
  scopeId: string
  regions: string[]
  enabled: boolean
  clusterCount: number
  lastSyncStatus: string
  lastSyncAt: string | null
  lastSyncError?: string
}

export type SyncRun = {
  id: string
  sourceId: string
  sourceName: string
  provider: Provider
  trigger: 'startup' | 'scheduled' | 'manual' | 'cron' | 'auto'
  status: 'queued' | 'running' | 'succeeded' | 'failed'
  discoveredCount: number
  changedCount: number
  removedCount: number
  error?: string
  queuedAt: string
  startedAt: string | null
  completedAt: string | null
}

export type ClusterSort = 'name' | 'provider' | 'status' | 'version' | 'nodes' | 'lastSeen'
export type SortOrder = 'asc' | 'desc'

export const clusterSorts: ClusterSort[] = [
  'name',
  'provider',
  'status',
  'version',
  'nodes',
  'lastSeen',
]

export type ClusterFilters = {
  provider?: Provider | ''
  source?: string
  search?: string
  /** A provider status, matched exactly (the API lower-cases it). */
  status?: string
  includeRemoved?: boolean
  /** Omitted keeps the API's default ordering. */
  sort?: ClusterSort | ''
  order?: SortOrder
  page?: number
  pageSize?: number
}

export type ClusterPage = {
  items: Cluster[]
  total: number
  page: number
  pageSize: number
}

export type NodePool = {
  id: string
  name: string
  desiredCount: number
  minCount: number | null
  maxCount: number | null
  autoscaling: 'enabled' | 'disabled' | 'unknown'
  status: string
  machineType?: string
  zones: string[]
  scalable: boolean
  unavailableReason?: string
}

export type ClusterNetworking = {
  provider: Provider
  endpointAccess: Cluster['endpointAccess']
  aws?: {
    vpcId?: string
    subnetIds: string[]
    clusterSecurityGroupId?: string
    additionalSecurityGroupIds: string[]
    publicAccessCidrs: string[]
    ipFamily?: string
    serviceIpv4Cidr?: string
    serviceIpv6Cidr?: string
  }
  gcp?: {
    network?: string
    subnetwork?: string
    podCidrs: string[]
    serviceCidrs: string[]
    controlPlaneIpv4Cidr?: string
    privateNodes: boolean
    privateEndpoint: boolean
    datapathProvider?: string
    networkPolicyEnabled: boolean
  }
  azure?: {
    subnetIds: string[]
    podSubnetIds: string[]
    networkPlugin?: string
    networkMode?: string
    networkPolicy?: string
    networkDataplane?: string
    podCidrs: string[]
    serviceCidrs: string[]
    dnsServiceIp?: string
    outboundType?: string
    loadBalancerSku?: string
    privateDnsZone?: string
  }
}

export type ClusterDetails = {
  cluster: Cluster
  capability: {
    canScaleNodes: boolean
    reason?: string
  }
  nodePools: NodePool[]
  networking: ClusterNetworking
}

export type ArgoAccess = {
  url: string
}

export type ScaleResult = {
  nodePoolId: string
  desiredCount: number
  status: 'accepted' | 'unchanged'
  providerOperationId?: string
}

export function getClusters(filters: ClusterFilters, signal?: AbortSignal) {
  const query = new URLSearchParams()
  if (filters.provider) query.set('provider', filters.provider)
  if (filters.source) query.set('source', filters.source)
  if (filters.search) query.set('search', filters.search)
  if (filters.status) query.set('status', filters.status)
  if (filters.includeRemoved) query.set('includeRemoved', 'true')
  if (filters.sort) {
    query.set('sort', filters.sort)
    query.set('order', filters.order ?? 'asc')
  }
  query.set('page', String(filters.page || 1))
  query.set('pageSize', String(filters.pageSize || 25))
  return request<ClusterPage>(`/clusters?${query}`, { signal })
}

export async function getSources(signal?: AbortSignal) {
  const response = await request<{ items: CloudSource[] }>('/cloud-sources', { signal })
  return response.items
}

export type SyncRunQuery = {
  /** 1–200; the API rejects anything else. */
  limit?: number
  sourceId?: string
}

/** The API's own cap on `limit`. */
export const maxSyncRuns = 200

/**
 * Recent sync runs, newest first. Called with only a signal it keeps the
 * short list the shell's sync heartbeat has always read.
 */
export async function getSyncRuns(signal?: AbortSignal): Promise<SyncRun[]>
export async function getSyncRuns(options: SyncRunQuery, signal?: AbortSignal): Promise<SyncRun[]>
export async function getSyncRuns(
  optionsOrSignal?: SyncRunQuery | AbortSignal,
  maybeSignal?: AbortSignal,
) {
  const isSignal = optionsOrSignal instanceof AbortSignal
  const options: SyncRunQuery = isSignal ? {} : (optionsOrSignal ?? {})
  const signal = isSignal ? optionsOrSignal : maybeSignal
  const query = new URLSearchParams({ limit: String(options.limit ?? 12) })
  if (options.sourceId) query.set('sourceId', options.sourceId)
  const response = await request<{ items: SyncRun[] }>(`/sync-runs?${query}`, { signal })
  return response.items
}

export function queueSourceSync(sourceId: string) {
  return request<SyncRun>(`/cloud-sources/${encodeURIComponent(sourceId)}/sync`, {
    method: 'POST',
  })
}

export type AutoSyncResult = {
  /** Runs this request performed; empty when every source was already fresh. */
  items: SyncRun[]
  /** How often each source is due for discovery (the backend's SYNC_INTERVAL). */
  intervalSeconds: number
}

/** Asks the API to discover every source whose last sync is older than its interval. */
export function refreshStaleSources(signal?: AbortSignal) {
  return request<AutoSyncResult>('/cloud-sources/refresh', { method: 'POST', signal })
}

export function getClusterDetails(clusterId: string, signal?: AbortSignal) {
  return request<ClusterDetails>(`/clusters/${encodeURIComponent(clusterId)}/details`, { signal })
}

export function getClusterArgoAccess(clusterId: string, signal?: AbortSignal) {
  return request<ArgoAccess>(`/clusters/${encodeURIComponent(clusterId)}/argo-access`, { signal })
}

export function scaleNodePool(clusterId: string, poolId: string, desiredCount: number) {
  return request<ScaleResult>(
    `/clusters/${encodeURIComponent(clusterId)}/node-pools/${encodeURIComponent(poolId)}/scale`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ desiredCount }),
    },
  )
}
