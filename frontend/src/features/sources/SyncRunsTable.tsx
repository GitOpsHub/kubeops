import type { CloudSource, SyncRun } from '../../api/inventory'
import { ProviderLogo } from '../../components/BrandIcons'
import { Button } from '../../components/ui/Button'
import { DataTable, type Column } from '../../components/ui/DataTable'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { ErrorText } from '../../components/ui/ErrorText'
import { FilterMenu } from '../../components/ui/FilterMenu'
import { LoadingState } from '../../components/ui/LoadingState'
import { Section } from '../../components/ui/Section'
import { Status } from '../../components/ui/Status'
import { Timestamp } from '../../components/ui/Timestamp'
import { useNow } from '../../hooks/useNow'
import { plural } from '../../lib/format'
import { syncTriggerLabel } from '../../lib/providers'
import { statusMeta } from '../../lib/status'
import { formatDuration, runCount, runDurationMs } from './run-format'

type Props = {
  runs: SyncRun[]
  loading: boolean
  error: Error | null
  onRetry: () => void
  sources: CloudSource[]
  sourceFilter: string
  onSourceFilterChange: (sourceId: string) => void
  /** Null when every run the API will return is already shown. */
  onLoadMore: (() => void) | null
  loadingMore: boolean
}

function Count({ run, value }: { run: SyncRun; value: number }) {
  const count = runCount(run, value)
  if (count === null) {
    return (
      <span className="cell-muted">
        <span aria-hidden="true">–</span>
        <span className="sr-only">Not reported</span>
      </span>
    )
  }
  return count === 0 ? <span className="cell-muted">0</span> : count
}

/** Every discovery run, newest first, with what it found and how long it took. */
export function SyncRunsTable({
  runs,
  loading,
  error,
  onRetry,
  sources,
  sourceFilter,
  onSourceFilterChange,
  onLoadMore,
  loadingMore,
}: Props) {
  const now = useNow()

  const columns: Column<SyncRun>[] = [
    {
      id: 'source',
      header: 'Source',
      minWidth: 180,
      cell: (run) => (
        <span className="run-source">
          <ProviderLogo provider={run.provider} className="source-logo" />
          <span className="truncate" title={run.sourceName}>
            {run.sourceName}
          </span>
        </span>
      ),
    },
    {
      id: 'result',
      header: 'Result',
      cell: (run) => <Status domain="run" status={run.status} />,
    },
    {
      id: 'trigger',
      header: 'Trigger',
      cell: (run) => <span className="cell-muted">{syncTriggerLabel(run.trigger)}</span>,
    },
    {
      id: 'found',
      header: 'Found',
      align: 'end',
      cell: (run) => <Count run={run} value={run.discoveredCount} />,
    },
    {
      id: 'changed',
      header: 'Changed',
      align: 'end',
      cell: (run) => <Count run={run} value={run.changedCount} />,
    },
    {
      id: 'removed',
      header: 'Removed',
      align: 'end',
      cell: (run) => <Count run={run} value={run.removedCount} />,
    },
    {
      id: 'duration',
      header: 'Duration',
      align: 'end',
      cell: (run) => formatDuration(runDurationMs(run, now)),
    },
    {
      id: 'started',
      header: 'Started',
      align: 'end',
      className: 'run-started',
      cell: (run) => <Timestamp value={run.startedAt ?? run.queuedAt} className="cell-muted" />,
    },
  ]

  return (
    <Section
      id="sync-runs"
      title="Sync runs"
      flush
      className="sync-runs"
      actions={
        <FilterMenu
          label="Source"
          allLabel="All sources"
          align="end"
          value={sourceFilter}
          options={sources.map((source) => ({
            value: source.id,
            label: source.name,
            icon: <ProviderLogo provider={source.provider} />,
          }))}
          onChange={onSourceFilterChange}
        />
      }
    >
      {loading ? (
        <LoadingState label="Loading sync runs…" rows={6} columns={6} />
      ) : error && runs.length === 0 ? (
        <ErrorState
          compact
          title="Sync runs could not be loaded"
          message={error.message}
          onRetry={onRetry}
        />
      ) : runs.length === 0 ? (
        <EmptyState
          compact
          title={sourceFilter ? 'No runs for this source yet' : 'No sync activity yet'}
          description="Runs appear here as sources sync."
          action={
            sourceFilter ? (
              <Button size="sm" onClick={() => onSourceFilterChange('')}>
                Show every source
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <DataTable
            variant="flush"
            className="runs-table"
            label="Sync runs"
            columns={columns}
            rows={runs}
            rowKey={(run) => run.id}
            rowTone={(run) => statusMeta('run', run.status).tone}
            renderExpanded={(run) =>
              run.error ? <ErrorText message={run.error} lines={1} /> : null
            }
            mobile={(run) => (
              <div className="run-block">
                <span className="run-source">
                  <ProviderLogo provider={run.provider} className="source-logo" />
                  <strong className="truncate">{run.sourceName}</strong>
                </span>
                <Timestamp value={run.startedAt ?? run.queuedAt} className="cell-muted" />
                <Status domain="run" status={run.status} />
                <span className="cell-muted">
                  {run.status === 'succeeded'
                    ? `${run.discoveredCount} found, ${run.changedCount} changed, ${run.removedCount} removed`
                    : syncTriggerLabel(run.trigger)}
                </span>
              </div>
            )}
          />
          <div className="table-footer">
            <span>Showing {plural(runs.length, 'run')}</span>
            {onLoadMore && (
              <Button size="sm" loading={loadingMore} onClick={onLoadMore}>
                Load more
              </Button>
            )}
          </div>
        </>
      )}
    </Section>
  )
}
