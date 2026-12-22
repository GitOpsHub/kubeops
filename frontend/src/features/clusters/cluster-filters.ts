import { clusterSorts, type ClusterSort, type Provider } from '../../api/inventory'
import { plural } from '../../lib/format'
import { providerLabels, providers } from '../../lib/providers'
import { normalise, statusMeta } from '../../lib/status'

export type ProviderFilter = Provider | 'all'

/**
 * The clusters list's URL contract. The overview's attention links build
 * `?search=&source=&status=`; `cluster=` is separate, and names the cluster
 * whose drawer is open (see `useClusterDrawer`).
 */
export const clusterUrlDefaults = {
  provider: 'all',
  search: '',
  source: '',
  status: '',
  removed: '',
  sort: '',
  order: 'asc',
  page: '1',
  pageSize: '25',
}

export const clusterPageSizes = [25, 50, 100]

export function parseProvider(value: string): ProviderFilter {
  return (providers as string[]).includes(value) ? (value as Provider) : 'all'
}

export function parseSort(value: string): ClusterSort | '' {
  return (clusterSorts as string[]).includes(value) ? (value as ClusterSort) : ''
}

export function parsePage(value: string) {
  return Math.max(1, Math.floor(Number(value)) || 1)
}

export function parsePageSize(value: string) {
  const size = Number(value)
  return clusterPageSizes.includes(size) ? size : clusterPageSizes[0]
}

/**
 * The next sort after a header click: a new column starts ascending (except
 * "last seen", where newest first is the useful read), the same column flips.
 */
export function nextSort(current: ClusterSort | '', order: string, column: ClusterSort) {
  if (current === column) return { sort: column, order: order === 'desc' ? 'asc' : 'desc' }
  return { sort: column, order: column === 'lastSeen' ? 'desc' : 'asc' }
}

/**
 * "14 clusters", or "4 of 14 clusters" once filtered. The fleet's size counts
 * live clusters only, so a list that includes removed ones is not part of it.
 */
export function inventorySummary(
  total: number,
  fleet: number,
  filtered: boolean,
  includeRemoved: boolean,
) {
  if (filtered && !includeRemoved && total <= fleet)
    return `${total} of ${plural(fleet, 'cluster')}`
  return plural(total, 'cluster')
}

/**
 * The sort menu of the phone list, which has no column headers to press. By
 * name is what the API does unasked, so that is the menu's default.
 */
export const clusterSortChoices = [
  { value: 'name:desc', label: 'Name, Z to A' },
  { value: 'status:asc', label: 'Status' },
  { value: 'provider:asc', label: 'Provider' },
  { value: 'version:asc', label: 'Oldest version first' },
  { value: 'version:desc', label: 'Newest version first' },
  { value: 'nodes:desc', label: 'Most nodes first' },
  { value: 'nodes:asc', label: 'Fewest nodes first' },
  { value: 'lastSeen:desc', label: 'Seen most recently' },
  { value: 'lastSeen:asc', label: 'Seen longest ago' },
]

/** The menu's value for a sort, '' being its default. */
export function sortChoice(sort: ClusterSort | '', order: string) {
  return !sort || (sort === 'name' && order === 'asc') ? '' : `${sort}:${order}`
}

// Each provider has its own word for a cluster in its steady state.
const settledProviders: Record<string, Provider> = {
  active: 'aws',
  running: 'gcp',
  succeeded: 'azure',
}

/**
 * A status as the filter names it. The list reads all three steady states as
 * "Active", but the API matches one word exactly, so the choice says whose it
 * is: "Active" alone would silently leave out GKE and AKS.
 */
export function statusFilterLabel(value: string) {
  const { label } = statusMeta('cluster', value)
  const provider = settledProviders[normalise(value)]
  return provider ? `${label} (${providerLabels[provider]})` : label
}

/**
 * The provider status values a filter can pick, grouped by what they mean.
 * The API matches them exactly, so these are the lower-cased words the
 * providers report.
 */
export const clusterStatusGroups: { group: string; values: string[] }[] = [
  { group: 'Healthy', values: ['active', 'running', 'succeeded'] },
  {
    group: 'Changing',
    values: [
      'creating',
      'provisioning',
      'updating',
      'upgrading',
      'reconciling',
      'pending',
      'starting',
      'scaling',
    ],
  },
  { group: 'Problems', values: ['degraded', 'error', 'failed', 'canceled'] },
  { group: 'Stopping', values: ['deleting', 'stopping', 'stopped'] },
]
