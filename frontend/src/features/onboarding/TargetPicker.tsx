import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Cluster } from '../../api/inventory'
import { ProviderLogo } from '../../components/BrandIcons'
import { Button } from '../../components/ui/Button'
import { buttonClass } from '../../components/ui/button-class'
import { DataTable, type Column } from '../../components/ui/DataTable'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { Switch } from '../../components/ui/Field'
import { LoadingState } from '../../components/ui/LoadingState'
import { SearchInput } from '../../components/ui/SearchInput'
import { Status } from '../../components/ui/Status'
import { Timestamp } from '../../components/ui/Timestamp'
import { Toolbar } from '../../components/ui/Toolbar'
import { plural } from '../../lib/format'
import { providerLabels } from '../../lib/providers'
import { clusterStatus } from '../../lib/status'
import { clusterInRegion, matchesSearch } from './onboarding-wizard'

type Props = {
  clusters: Cluster[]
  loading: boolean
  loadError: string
  onRetry: () => void
  region: string
  selectedIds: string[]
  onSelectionChange: (ids: string[]) => void
  showAll: boolean
  onShowAllChange: (showAll: boolean) => void
  error?: string
}

/** The message itself is drawn beside Next, where the operator is looking. */
export const targetsErrorId = 'onboarding-targets-error'

/**
 * Clusters in the chosen region. "Show all clusters" is how those elsewhere
 * are reached — never by silently widening the default list.
 */
export function TargetPicker({
  clusters,
  loading,
  loadError,
  onRetry,
  region,
  selectedIds,
  onSelectionChange,
  showAll,
  onShowAllChange,
  error,
}: Props) {
  const [search, setSearch] = useState('')
  const selected = useMemo(() => new Set(selectedIds), [selectedIds])

  const inRegion = useMemo(
    () => clusters.filter((cluster) => clusterInRegion(cluster, region)),
    [clusters, region],
  )
  const scoped = showAll ? clusters : inRegion
  const visible = scoped.filter((cluster) => matchesSearch(cluster, search))
  const visibleIds = new Set(visible.map((cluster) => cluster.id))
  const hiddenSelected = selectedIds.filter((id) => !visibleIds.has(id)).length

  function toggle(id: string) {
    onSelectionChange(
      selected.has(id) ? selectedIds.filter((item) => item !== id) : [...selectedIds, id],
    )
  }

  function selectVisible() {
    onSelectionChange([
      ...selectedIds,
      ...visible.map((c) => c.id).filter((id) => !selected.has(id)),
    ])
  }

  if (loading) return <LoadingState label="Loading clusters…" rows={4} columns={5} />
  if (loadError && clusters.length === 0) {
    return (
      <ErrorState
        titleAs="h3"
        title="Clusters could not be loaded"
        message={loadError}
        onRetry={onRetry}
      />
    )
  }
  if (clusters.length === 0) {
    return (
      <EmptyState
        titleAs="h3"
        title="No active clusters"
        description="Clusters appear here once a cloud source has discovered them."
        action={
          <Link className={buttonClass('secondary')} to="/sources">
            View cloud sources
          </Link>
        }
      />
    )
  }

  const checkbox = (cluster: Cluster) => (
    <input
      type="checkbox"
      className="target-checkbox"
      aria-label={`Select ${cluster.name}`}
      aria-describedby={error ? targetsErrorId : undefined}
      checked={selected.has(cluster.id)}
      // The row takes clicks too; without this one press would toggle twice.
      onClick={(event) => event.stopPropagation()}
      onChange={() => toggle(cluster.id)}
    />
  )
  const name = (cluster: Cluster) => (
    <span className="target-name">
      <ProviderLogo provider={cluster.provider} />
      <span>{cluster.name}</span>
    </span>
  )

  const columns: Column<Cluster>[] = [
    {
      id: 'select',
      header: null,
      headerLabel: 'Select',
      className: 'col-select',
      cell: checkbox,
    },
    { id: 'name', header: 'Cluster', cell: name },
    {
      id: 'status',
      header: 'Status',
      cell: (cluster) => <Status domain="cluster" status={clusterStatus(cluster)} />,
    },
    {
      id: 'source',
      header: 'Source',
      cell: (cluster) => (
        <span className="cell-muted">
          {providerLabels[cluster.provider]}, {cluster.sourceName}
        </span>
      ),
    },
    // Only worth a column when it can differ.
    ...(showAll
      ? [
          {
            id: 'location',
            header: 'Location',
            cell: (cluster: Cluster) => cluster.location || 'Not reported',
          },
        ]
      : []),
    {
      id: 'version',
      header: 'Version',
      cell: (cluster) => (
        <span className="mono">{cluster.kubernetesVersion || 'Not reported'}</span>
      ),
    },
    {
      id: 'seen',
      header: 'Last seen',
      cell: (cluster) => <Timestamp className="cell-muted" value={cluster.lastSeenAt} />,
    },
  ]

  let body
  if (scoped.length === 0) {
    body = (
      <EmptyState
        titleAs="h3"
        title={`No clusters in ${region}`}
        description="Clusters in other regions are hidden."
        action={<Button onClick={() => onShowAllChange(true)}>Include every region</Button>}
      />
    )
  } else if (visible.length === 0) {
    body = (
      <EmptyState
        titleAs="h3"
        title={`No clusters match “${search.trim()}”`}
        description="Search matches cluster, source, location and provider."
        action={<Button onClick={() => setSearch('')}>Clear search</Button>}
      />
    )
  } else {
    body = (
      <DataTable
        label="Target clusters"
        className="target-table"
        variant="flush"
        columns={columns}
        rows={visible}
        rowKey={(cluster) => cluster.id}
        onRowClick={(cluster) => toggle(cluster.id)}
        focusableRows={false}
        rowClassName={(cluster) => (selected.has(cluster.id) ? 'is-selected' : '')}
        mobile={(cluster) => (
          <div className="target-row">
            {checkbox(cluster)}
            <div className="target-row-copy">
              <span className="target-row-line">
                {name(cluster)}
                <Status domain="cluster" status={clusterStatus(cluster)} />
              </span>
              <span className="target-row-line cell-muted">
                <span>
                  {cluster.location || 'Location not reported'}, {cluster.kubernetesVersion}
                </span>
                <Timestamp value={cluster.lastSeenAt} />
              </span>
            </div>
          </div>
        )}
      />
    )
  }

  const canSelectMore = visible.some((cluster) => !selected.has(cluster.id))
  return (
    <>
      <Toolbar
        label="Filter target clusters"
        summary={
          showAll
            ? `${plural(clusters.length, 'cluster')} in every region`
            : `${inRegion.length} of ${plural(clusters.length, 'cluster')} in ${region}`
        }
        search={
          <SearchInput
            label="Search clusters"
            placeholder="Search clusters"
            value={search}
            onChange={setSearch}
          />
        }
        filters={
          <Switch
            label="Show all clusters"
            checked={showAll}
            onChange={(event) => onShowAllChange(event.target.checked)}
          />
        }
        chips={
          (canSelectMore || selectedIds.length > 0) && (
            <div className="target-selection">
              {canSelectMore && (
                <button type="button" className="link-button" onClick={selectVisible}>
                  Select shown
                </button>
              )}
              {selectedIds.length > 0 && (
                <button type="button" className="link-button" onClick={() => onSelectionChange([])}>
                  Clear selection
                </button>
              )}
              {hiddenSelected > 0 && (
                <span className="muted">
                  {hiddenSelected} selected {hiddenSelected === 1 ? 'cluster is' : 'clusters are'}{' '}
                  not shown
                </span>
              )}
            </div>
          )
        }
      />
      {body}
    </>
  )
}
