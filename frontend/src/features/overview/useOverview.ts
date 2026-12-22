import { getClusters, getSources, type CloudSource, type Cluster } from '../../api/inventory'
import { getOverview, type Overview } from '../../api/overview'
import { useReloadAfterAutoSync } from '../../hooks/useAutoSync'
import { usePolledResource } from '../../hooks/usePolledResource'

const pollIntervalMs = 30_000
/** Past this a square per cluster is a texture, not a picture. */
export const fleetMapLimit = 300
/** The most the API returns in one page. */
const pageSize = 200

export type FleetInventory =
  | { state: 'ready'; sources: CloudSource[]; clusters: Cluster[] }
  /** Too many clusters to draw one by one. */
  | { state: 'large' }
  | { state: 'failed' }

async function getFleet(signal: AbortSignal): Promise<FleetInventory> {
  try {
    const [sources, first] = await Promise.all([
      getSources(signal),
      getClusters({ page: 1, pageSize }, signal),
    ])
    if (first.total > fleetMapLimit) return { state: 'large' }
    const rest = first.total > pageSize ? await getClusters({ page: 2, pageSize }, signal) : null
    return { state: 'ready', sources, clusters: [...first.items, ...(rest?.items ?? [])] }
  } catch {
    // The map is an extra: the overview still has the totals to show.
    return { state: 'failed' }
  }
}

async function load(signal: AbortSignal): Promise<{ overview: Overview; fleet: FleetInventory }> {
  const [overview, fleet] = await Promise.all([getOverview(signal), getFleet(signal)])
  return { overview, fleet }
}

/** The fleet summary and the clusters behind it, read together so they agree. */
export function useOverview() {
  const resource = usePolledResource(load, { intervalMs: pollIntervalMs })
  useReloadAfterAutoSync(resource.reload)
  return resource
}
