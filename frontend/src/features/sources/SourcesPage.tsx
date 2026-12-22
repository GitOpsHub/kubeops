import { useEffect, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { Banner } from '../../components/ui/Banner'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { LoadingState } from '../../components/ui/LoadingState'
import { PageHeader } from '../../components/ui/PageHeader'
import { RefreshIndicator } from '../../components/ui/RefreshIndicator'
import { useSyncInterval } from '../../hooks/useAutoSync'
import { useNow } from '../../hooks/useNow'
import { useUrlState } from '../../hooks/useUrlState'
import type { AppShellContext } from '../../lib/app-shell'
import { describeInterval } from '../../lib/providers'
import { SourcesTable } from './SourcesTable'
import { SyncRunsTable } from './SyncRunsTable'
import { rankSources } from './source-standing'
import { historySlots, useSources } from './useSources'
import './sources.css'

export function SourcesPage() {
  const { refreshSyncStatus } = useOutletContext<AppShellContext>()
  const now = useNow()
  // `?source=` is how the overview's links point at one source.
  const [url, setUrl] = useUrlState({ source: '' })
  const { inventory, runs, history, syncing, sync, reload, loadMore } = useSources(
    url.source,
    refreshSyncStatus,
  )
  const syncIntervalMs = useSyncInterval()
  const sources = inventory.data?.sources ?? []
  const ranked = rankSources(sources, syncIntervalMs, now)

  // Only the source the page was opened on: choosing one here goes to its runs.
  const [linkedSource] = useState(url.source)
  useEffect(() => {
    if (!linkedSource || inventory.loading) return
    document.getElementById(`source-${linkedSource}`)?.scrollIntoView?.({ block: 'center' })
  }, [linkedSource, inventory.loading])

  function showRuns() {
    document.getElementById('sync-runs')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }

  const unavailable = !inventory.data && inventory.error
  const runsShown = sources.length > 0 || Boolean(runs.data?.length) || inventory.loading

  return (
    <section className="page page--sheet" aria-labelledby="sources-heading">
      <PageHeader
        id="sources-heading"
        title="Cloud sources"
        meta={
          <span className="sources-meta">
            <span>Each source syncs automatically every {describeInterval(syncIntervalMs)}</span>
            <RefreshIndicator
              lastUpdated={inventory.lastUpdated}
              refreshing={inventory.refreshing || runs.refreshing}
              failed={Boolean(inventory.error)}
            />
          </span>
        }
      />

      {inventory.data && inventory.error && (
        <Banner
          tone="error"
          title="Sources could not be refreshed"
          onRetry={() => void inventory.reload()}
        >
          {inventory.error.message}
        </Banner>
      )}

      <div className="sources-region">
        {inventory.loading ? (
          <LoadingState label="Loading cloud sources…" rows={5} columns={5} />
        ) : unavailable ? (
          <ErrorState
            title="Sources could not be loaded"
            message={unavailable.message}
            onRetry={() => void reload()}
          />
        ) : sources.length === 0 ? (
          <EmptyState
            title="No cloud sources configured"
            description={
              <>
                Add a row to the <code>cloud_sources</code> table, or a source to{' '}
                <code>config/cloud-sources.yaml</code>, to begin discovery.
              </>
            }
          />
        ) : (
          <SourcesTable
            sources={ranked}
            history={history}
            slots={historySlots}
            selectedId={url.source}
            syncing={syncing}
            onSync={(source) => void sync(source)}
            onSelect={showRuns}
          />
        )}
      </div>

      {!unavailable && runsShown && (
        <SyncRunsTable
          runs={runs.data ?? []}
          loading={runs.loading}
          error={runs.error}
          onRetry={() => void runs.reload()}
          sources={sources}
          sourceFilter={url.source}
          onSourceFilterChange={(sourceId) => setUrl({ source: sourceId })}
          onLoadMore={loadMore}
          loadingMore={runs.refreshing}
        />
      )}
    </section>
  )
}
