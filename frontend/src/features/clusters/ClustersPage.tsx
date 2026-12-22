import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { Cluster } from '../../api/inventory'
import { ProviderLogo } from '../../components/BrandIcons'
import { Banner } from '../../components/ui/Banner'
import { Button } from '../../components/ui/Button'
import { DataTable, type Column } from '../../components/ui/DataTable'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { Switch } from '../../components/ui/Field'
import { FilterMenu, type FilterMenuOption } from '../../components/ui/FilterMenu'
import { LoadingState } from '../../components/ui/LoadingState'
import { PageHeader } from '../../components/ui/PageHeader'
import { Pagination } from '../../components/ui/Pagination'
import { RefreshIndicator } from '../../components/ui/RefreshIndicator'
import { SearchInput } from '../../components/ui/SearchInput'
import { Segments } from '../../components/ui/Segments'
import { StatusMark } from '../../components/ui/StatusMark'
import { Toolbar } from '../../components/ui/Toolbar'
import { useSyncInterval } from '../../hooks/useAutoSync'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { useNow } from '../../hooks/useNow'
import { maxWidth } from '../../lib/breakpoints'
import { plural, versionParts } from '../../lib/format'
import { providerLabels, providers } from '../../lib/providers'
import { countBehind } from '../sources/source-standing'
import { ClusterDetailDrawer } from './ClusterDetailDrawer'
import { ClusterStatus, ClusterTrouble, LastSeen } from './ClusterStatus'
import { accessLabels } from './cluster-facts'
import {
  clusterPageSizes,
  clusterSortChoices,
  clusterStatusGroups,
  sortChoice,
  statusFilterLabel,
  type ProviderFilter,
} from './cluster-filters'
import { useClusterDrawer } from './useClusterDrawer'
import { useClusterInventory } from './useClusterInventory'
import './clusters.css'

const statusOptions: FilterMenuOption[] = clusterStatusGroups.flatMap(({ group, values }) =>
  values.map((value) => ({ value, group, label: statusFilterLabel(value) })),
)

function Missing() {
  return (
    <span className="cell-muted">
      <span aria-hidden="true">–</span>
      <span className="sr-only">Not reported</span>
    </span>
  )
}

function Version({ version }: { version: string }) {
  if (!version) return <Missing />
  const { short, rest } = versionParts(version)
  return (
    <span className="mono cluster-version" title={version}>
      {short}
      <span className="cell-muted cluster-version-build">{rest}</span>
    </span>
  )
}

export function ClustersPage() {
  const view = useClusterInventory()
  const { inventory, clusters, sources, filters, counts, fleetTotal } = view
  const drawer = useClusterDrawer()
  const behind = countBehind(sources, useSyncInterval(), useNow())
  const loaded = inventory.data !== undefined
  const isPhone = useMediaQuery(maxWidth('sm'))

  const name = (cluster: Cluster) => (
    <Link
      className="name-link cluster-name"
      to={drawer.linkTo(cluster.id)}
      state={drawer.linkState}
      // The row opens the drawer too, and one click must not open it twice.
      onClick={(event) => event.stopPropagation()}
    >
      {cluster.name}
    </Link>
  )

  const columns: Column<Cluster>[] = [
    { id: 'name', header: 'Name', sortable: true, minWidth: 180, cell: name },
    {
      id: 'status',
      header: 'Status',
      sortable: true,
      cell: (cluster) => <ClusterStatus cluster={cluster} />,
    },
    {
      id: 'provider',
      header: 'Provider',
      sortable: true,
      cell: (cluster) => (
        <span className="cluster-provider">
          <ProviderLogo provider={cluster.provider} />
          {providerLabels[cluster.provider]}
          <span className="cell-muted cluster-source-name">{cluster.sourceName}</span>
        </span>
      ),
    },
    {
      id: 'location',
      header: 'Location',
      className: 'cluster-location-column',
      cell: (cluster) =>
        cluster.location ? <span className="cell-muted">{cluster.location}</span> : <Missing />,
    },
    {
      id: 'version',
      header: 'Version',
      sortable: true,
      cell: (cluster) => <Version version={cluster.kubernetesVersion} />,
    },
    {
      id: 'nodes',
      header: 'Nodes',
      sortable: true,
      align: 'end',
      cell: (cluster) => cluster.nodeCount ?? <Missing />,
    },
    {
      id: 'access',
      header: 'Access',
      className: 'cluster-access-column',
      cell: ({ endpointAccess }) => {
        const label = accessLabels[endpointAccess]
        if (!label) return <Missing />
        // Reachable from the internet is worth noticing, but is not a fault.
        return endpointAccess === 'private' ? (
          <span className="cell-muted">{label}</span>
        ) : (
          <strong>{label}</strong>
        )
      },
    },
    {
      id: 'lastSeen',
      header: 'Last seen',
      sortable: true,
      align: 'end',
      cell: (cluster) => <LastSeen cluster={cluster} />,
    },
  ]

  const providerOptions = [
    { value: 'all' as ProviderFilter, label: 'All', count: fleetTotal },
    ...providers.map((item) => ({
      value: item as ProviderFilter,
      label: providerLabels[item],
      count: counts[item],
      icon: <ProviderLogo provider={item} />,
    })),
  ].map((option) => ({
    ...option,
    // Not known until the sources have loaded, and unknown is not 0.
    count: loaded ? option.count : undefined,
    ariaLabel: loaded ? `${option.label}, ${plural(option.count, 'cluster')}` : option.label,
  }))

  const sourceOptions: FilterMenuOption[] = sources
    .filter((item) => filters.provider === 'all' || item.provider === filters.provider)
    .map((item) => ({
      value: item.id,
      label: item.name,
      icon: <ProviderLogo provider={item.provider} />,
    }))

  return (
    <section className="page page--sheet clusters-page" aria-labelledby="clusters-heading">
      <PageHeader
        id="clusters-heading"
        title="Clusters"
        meta={
          <RefreshIndicator
            lastUpdated={inventory.lastUpdated}
            refreshing={inventory.refreshing}
            failed={Boolean(inventory.error)}
          />
        }
      />

      {!loaded && inventory.error ? (
        <ErrorState
          title="Clusters could not be loaded"
          message={inventory.error.message}
          onRetry={() => void inventory.reload()}
        />
      ) : (
        <>
          {inventory.error && (
            <Banner
              tone="error"
              title="Clusters could not be refreshed"
              onRetry={() => void inventory.reload()}
            >
              {inventory.error.message}
            </Banner>
          )}

          <Toolbar
            label="Filter clusters"
            search={
              <SearchInput
                label="Search clusters"
                placeholder="Search by name"
                value={view.draft}
                onChange={view.setSearch}
              />
            }
            filters={
              <>
                <Segments
                  label="Filter by cloud provider"
                  options={providerOptions}
                  value={filters.provider}
                  onChange={view.selectProvider}
                />
                <FilterMenu
                  label="Source"
                  allLabel="All sources"
                  value={filters.source}
                  options={sourceOptions}
                  fallbackLabel={(id) => sources.find((item) => item.id === id)?.name ?? id}
                  onChange={(source) => view.setFilters({ source })}
                />
                <FilterMenu
                  label="Status"
                  allLabel="Any status"
                  value={filters.status}
                  options={statusOptions}
                  fallbackLabel={statusFilterLabel}
                  onChange={(status) => view.setFilters({ status })}
                />
                <Switch
                  label="Show removed"
                  checked={filters.includeRemoved}
                  onChange={(event) => view.setFilters({ removed: event.target.checked })}
                  className="cluster-removed-switch"
                />
                {view.hasFilters && (
                  <button type="button" className="link-button cluster-reset" onClick={view.clear}>
                    Reset filters
                  </button>
                )}
              </>
            }
            summary={view.summary}
            end={
              // The phone list has no column headers to sort by.
              isPhone && (
                <FilterMenu
                  label="Sort"
                  align="end"
                  allLabel="Name, A to Z"
                  value={sortChoice(filters.sort, filters.order)}
                  options={clusterSortChoices}
                  fallbackLabel={() => 'Custom'}
                  onChange={view.setSort}
                />
              )
            }
          />

          {behind > 0 && (
            <p className="clusters-behind">
              <StatusMark tone="warn" />
              <span>
                <Link to="/sources">{plural(behind, 'source')}</Link>{' '}
                {behind === 1 ? 'is behind, so its' : 'are behind, so their'} clusters may be out of
                date
              </span>
            </p>
          )}

          <div className="clusters-list" aria-busy={inventory.loading || inventory.refreshing}>
            {inventory.loading || view.pastEnd ? (
              <LoadingState label="Loading cluster inventory…" rows={8} columns={8} />
            ) : clusters.length === 0 ? (
              <EmptyState
                title={
                  view.hasFilters ? 'Nothing matches those filters' : 'No clusters discovered yet'
                }
                description={
                  view.hasFilters
                    ? 'Try a different search, or clear the filters to see every cluster.'
                    : 'Sync an enabled cloud source to pull your clusters in.'
                }
                action={
                  view.hasFilters ? (
                    <Button onClick={view.clear}>Clear filters</Button>
                  ) : (
                    <Link to="/sources">Open cloud sources</Link>
                  )
                }
              />
            ) : (
              <DataTable
                variant="flush"
                label="Clusters"
                columns={columns}
                rows={clusters}
                rowKey={(cluster) => cluster.id}
                sort={filters.sort ? { column: filters.sort, direction: filters.order } : undefined}
                onSort={view.toggleSort}
                onRowClick={(cluster) => drawer.open(cluster.id)}
                // The name is each row's keyboard way in; a focusable row as
                // well would make every row two tab stops.
                focusableRows={false}
                rowClassName={(cluster) => (cluster.removedAt ? 'is-removed' : '')}
                mobile={(cluster) => <ClusterListRow cluster={cluster} name={name(cluster)} />}
              />
            )}
          </div>

          <Pagination
            page={filters.page}
            pageSize={filters.pageSize}
            total={view.total}
            pageSizeOptions={clusterPageSizes}
            onPageChange={view.setPage}
            onPageSizeChange={view.setPageSize}
            noun={['cluster', 'clusters']}
            pageSizeLabel="Clusters per page"
            label="Clusters pagination"
          />
        </>
      )}

      {drawer.openId && (
        <ClusterDetailDrawer
          key={drawer.openId}
          clusterId={drawer.openId}
          row={clusters.find((cluster) => cluster.id === drawer.openId)}
          onClose={drawer.close}
        />
      )}
    </section>
  )
}

function ClusterListRow({ cluster, name }: { cluster: Cluster; name: ReactNode }) {
  const facts = [
    providerLabels[cluster.provider],
    cluster.location,
    versionParts(cluster.kubernetesVersion).short,
    // Go sends null for a count it does not have.
    cluster.nodeCount === null ? '' : plural(cluster.nodeCount, 'node'),
  ]
  return (
    <div className="cluster-list-row">
      <span className="cluster-list-name">
        <ClusterStatus cluster={cluster} quiet />
        {name}
      </span>
      <LastSeen cluster={cluster} />
      <span className="cell-muted">{facts.filter(Boolean).join(', ')}</span>
      <ClusterTrouble cluster={cluster} />
    </div>
  )
}
