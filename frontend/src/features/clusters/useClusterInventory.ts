import { useCallback, useEffect, useState } from 'react'
import { getClusters, getSources, type ClusterSort, type SortOrder } from '../../api/inventory'
import { useReloadAfterAutoSync } from '../../hooks/useAutoSync'
import { usePolledResource } from '../../hooks/usePolledResource'
import { useUrlState } from '../../hooks/useUrlState'
import { emptyProviderCounts, providers } from '../../lib/providers'
import {
  clusterUrlDefaults,
  inventorySummary,
  nextSort,
  parsePage,
  parsePageSize,
  parseProvider,
  parseSort,
  type ProviderFilter,
} from './cluster-filters'

const pollIntervalMs = 30_000
const searchDebounceMs = 250

/** The filters in the URL, the page of clusters they select, and the sources. */
export function useClusterInventory() {
  const [url, setUrl] = useUrlState(clusterUrlDefaults)
  const provider = parseProvider(url.provider)
  const providerParam = provider === 'all' ? '' : provider
  const { search, source, status } = url
  const sort = parseSort(url.sort)
  const order: SortOrder = url.order === 'desc' ? 'desc' : 'asc'
  const page = parsePage(url.page)
  const pageSize = parsePageSize(url.pageSize)
  const includeRemoved = url.removed === 'true'

  // What the search box shows runs ahead of the URL by the debounce. When the
  // URL moves on its own (a cleared filter, back/forward), the box follows it.
  const [draft, setDraft] = useState(search)
  const [syncedSearch, setSyncedSearch] = useState(search)
  if (syncedSearch !== search) {
    setSyncedSearch(search)
    setDraft(search)
  }
  useEffect(() => {
    if (draft === search) return
    const timer = window.setTimeout(() => setUrl({ search: draft, page: 1 }), searchDebounceMs)
    return () => window.clearTimeout(timer)
  }, [draft, search, setUrl])

  // Names the question, so an answer to an earlier one is not mistaken for it.
  const question = JSON.stringify([providerParam, search, source, status, includeRemoved, pageSize])
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [clusterPage, sources] = await Promise.all([
        getClusters(
          {
            provider: providerParam,
            search,
            source,
            status,
            includeRemoved,
            sort,
            order,
            page,
            pageSize,
          },
          signal,
        ),
        getSources(signal),
      ])
      return { clusterPage, sources, question }
    },
    [question, providerParam, search, source, status, includeRemoved, sort, order, page, pageSize],
  )
  const inventory = usePolledResource(load, { intervalMs: pollIntervalMs })
  useReloadAfterAutoSync(inventory.reload)

  const sources = inventory.data?.sources ?? []
  const total = inventory.data?.clusterPage.total ?? 0
  // A bookmarked page past the end snaps back to the last real page, but only
  // on the total for the filters in the URL now.
  const lastPage = Math.max(1, Math.ceil(total / pageSize))
  const pastEnd = inventory.data?.question === question && page > lastPage
  useEffect(() => {
    if (pastEnd) setUrl({ page: lastPage })
  }, [pastEnd, lastPage, setUrl])

  const counts = emptyProviderCounts()
  for (const item of sources) counts[item.provider] += item.clusterCount
  const fleetTotal = providers.reduce((sum, item) => sum + counts[item], 0)
  const hasFilters = Boolean(draft || source || status || includeRemoved || provider !== 'all')

  return {
    inventory,
    clusters: inventory.data?.clusterPage.items ?? [],
    sources,
    total,
    /** The page in the URL does not exist; the last one is about to replace it. */
    pastEnd,
    counts,
    fleetTotal,
    /** Empty until the first load: a count that is not known yet is not 0. */
    summary: inventory.data ? inventorySummary(total, fleetTotal, hasFilters, includeRemoved) : '',
    filters: { provider, source, status, includeRemoved, sort, order, page, pageSize },
    hasFilters,
    draft,
    setSearch: setDraft,
    setFilters: (changes: { source?: string; status?: string; removed?: boolean }) =>
      setUrl({ ...changes, page: 1 }),
    selectProvider: (next: ProviderFilter) => {
      // A source belongs to one provider, so a source filter does not survive
      // the switch to another.
      const keep = next === 'all' || providerOf(source) === next
      setUrl({ provider: next, source: keep ? source : '', page: 1 })
    },
    clear: () => {
      setDraft('')
      setUrl({ provider: 'all', search: '', source: '', status: '', removed: false, page: 1 })
    },
    toggleSort: (column: string) =>
      setUrl({ ...nextSort(sort, order, column as ClusterSort), page: 1 }),
    /** Takes a `sort:order` pair, or '' for the default. */
    setSort: (choice: string) => {
      const [nextColumn = '', nextOrder = 'asc'] = choice.split(':')
      setUrl({ sort: nextColumn, order: nextOrder, page: 1 })
    },
    setPage: (next: number) => setUrl({ page: next }),
    setPageSize: (size: number) => setUrl({ pageSize: size, page: 1 }),
  }

  function providerOf(sourceId: string) {
    return sources.find((item) => item.id === sourceId)?.provider
  }
}
