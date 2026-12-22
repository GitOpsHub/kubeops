import { useCallback, useMemo, useState } from 'react'
import { errorMessage } from '../../api/client'
import {
  getSources,
  getSyncRuns,
  maxSyncRuns,
  queueSourceSync,
  type CloudSource,
} from '../../api/inventory'
import { useToast } from '../../components/ui/toast-context'
import { useReloadAfterAutoSync } from '../../hooks/useAutoSync'
import { usePolledResource } from '../../hooks/usePolledResource'
import { runsBySource } from './run-format'

const pollIntervalMs = 15_000
/** Runs in each source's strip. */
export const historySlots = 20
const runsPageSize = 25

/** The sources, their recent runs, and the filtered page of runs below them. */
export function useSources(sourceFilter: string, refreshSyncStatus: () => Promise<void>) {
  const toast = useToast()
  const [syncing, setSyncing] = useState<Set<string>>(() => new Set())
  const [limit, setLimit] = useState(runsPageSize)
  const [limitFor, setLimitFor] = useState(sourceFilter)
  if (limitFor !== sourceFilter) {
    setLimitFor(sourceFilter)
    setLimit(runsPageSize)
  }

  // The strips read one wide window of runs across every source; the table
  // asks for exactly the slice it shows, so a filter or "Load more" never
  // refetches the sources.
  const loadSources = useCallback(async (signal: AbortSignal) => {
    const [sources, history] = await Promise.all([
      getSources(signal),
      getSyncRuns({ limit: maxSyncRuns }, signal),
    ])
    return { sources, history }
  }, [])
  const inventory = usePolledResource(loadSources, { intervalMs: pollIntervalMs })
  const loadRuns = useCallback(
    (signal: AbortSignal) => getSyncRuns({ limit, sourceId: sourceFilter }, signal),
    [limit, sourceFilter],
  )
  const runs = usePolledResource(loadRuns, { intervalMs: pollIntervalMs })

  async function reload() {
    await Promise.all([inventory.reload(), runs.reload()])
  }
  useReloadAfterAutoSync(reload)

  const history = useMemo(
    () => runsBySource(inventory.data?.history ?? [], historySlots),
    [inventory.data],
  )

  async function sync(source: CloudSource) {
    setSyncing((current) => new Set(current).add(source.id))
    try {
      await queueSourceSync(source.id)
      toast.success(`Sync queued for ${source.name}.`)
      await Promise.all([reload(), refreshSyncStatus()])
    } catch (error) {
      toast.error('Sync could not be started', {
        description: errorMessage(error, 'The request was rejected.'),
      })
    } finally {
      setSyncing((current) => {
        const next = new Set(current)
        next.delete(source.id)
        return next
      })
    }
  }

  const shown = runs.data?.length ?? 0
  return {
    inventory,
    runs,
    history,
    syncing,
    sync,
    reload,
    loadMore:
      shown >= limit && limit < maxSyncRuns
        ? () => setLimit((current) => Math.min(maxSyncRuns, current + runsPageSize))
        : null,
  }
}
