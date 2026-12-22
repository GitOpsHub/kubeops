import { Link } from 'react-router-dom'
import { SyncLinkLegend } from '../../components/SyncLink'
import { Banner } from '../../components/ui/Banner'
import { Button } from '../../components/ui/Button'
import { buttonClass } from '../../components/ui/button-class'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { FilterMenu } from '../../components/ui/FilterMenu'
import { LoadingState } from '../../components/ui/LoadingState'
import { PageHeader } from '../../components/ui/PageHeader'
import { Pagination } from '../../components/ui/Pagination'
import { RefreshIndicator } from '../../components/ui/RefreshIndicator'
import { Segments } from '../../components/ui/Segments'
import { useStoredPreference } from '../../hooks/useStoredPreference'
import { sortChoices } from './application-matrix'
import type { SortDirection, SortKey } from './application-groups'
import { ApplicationMatrix } from './ApplicationMatrix'
import { ApplicationTable } from './ApplicationTable'
import { ApplicationToolbar } from './ApplicationToolbar'
import { pageSizeOptions, useApplicationsQuery } from './useApplicationsQuery'
import './applications.css'

// `tiles` is the stored name of the default view from when it was tiles;
// renaming it would forget everyone's choice.
type ViewMode = 'tiles' | 'table'

export function ApplicationsPage() {
  const [storedView, setView] = useStoredPreference<ViewMode>('kubeops.applications.view', 'tiles')
  const view: ViewMode = storedView === 'table' ? 'table' : 'tiles'
  const apps = useApplicationsQuery()
  const { query, loaded, filters, filteredGroups, visibleGroups } = apps
  const { page, pageSize, sortKey, sortDirection } = filters

  let content
  if (!loaded && query.error) {
    content = (
      <ErrorState
        titleAs="h2"
        title="Applications could not be loaded"
        message={query.error.message}
        onRetry={() => void query.reload()}
      />
    )
  } else if (!loaded) {
    content = (
      <LoadingState label="Loading applications…" rows={8} columns={view === 'table' ? 6 : 4} />
    )
  } else if (filteredGroups.length === 0) {
    content = apps.hasFilters ? (
      <EmptyState
        titleAs="h2"
        title="No applications match"
        description="Try another search, or clear the filters to see every application."
        action={<Button onClick={apps.clearAllFilters}>Clear filters</Button>}
      />
    ) : (
      <EmptyState
        titleAs="h2"
        title="No applications yet"
        description="Onboard one, and its versions, sync and health appear here for every environment."
        action={
          <Link className={buttonClass('secondary')} to="/applications/new">
            Onboard application
          </Link>
        }
      />
    )
  } else {
    content = (
      <>
        <div className="matrix-key">
          <SyncLinkLegend />
          {view === 'tiles' && <p>Bold: differs from the next environment</p>}
        </div>
        {view === 'tiles' ? (
          <ApplicationMatrix groups={visibleGroups} environments={apps.environmentOptions} />
        ) : (
          <ApplicationTable
            groups={visibleGroups}
            sources={apps.sources}
            sortKey={sortKey}
            sortDirection={sortDirection}
            onSort={apps.toggleSort}
          />
        )}
        <Pagination
          page={page}
          pageSize={pageSize}
          total={filteredGroups.length}
          pageSizeOptions={pageSizeOptions}
          onPageChange={(next) => apps.updateParams({ page: String(next) }, false)}
          onPageSizeChange={(size) => apps.updateParams({ pageSize: String(size) })}
          noun={['application', 'applications']}
          summary="range"
          pageSizeLabel="Applications per page"
          label="Applications pagination"
        />
      </>
    )
  }

  return (
    <section className="page page--sheet applications-page" aria-labelledby="applications-heading">
      <PageHeader
        id="applications-heading"
        title="Applications"
        actions={
          <>
            <Segments<ViewMode>
              label="Applications view"
              value={view}
              onChange={setView}
              options={[
                { value: 'tiles', label: 'By environment' },
                { value: 'table', label: 'Table' },
              ]}
            />
            <Link className={buttonClass('primary')} to="/applications/new">
              Onboard application
            </Link>
          </>
        }
        meta={
          <RefreshIndicator
            lastUpdated={loaded ? query.lastUpdated : null}
            refreshing={query.refreshing}
            failed={Boolean(query.error)}
          />
        }
      />

      {loaded && query.error && (
        <Banner
          tone="error"
          title="Applications could not be refreshed"
          onRetry={() => void query.reload()}
        >
          {query.error.message}
        </Banner>
      )}

      {/* Nothing to filter once the first load has failed. */}
      {(loaded || !query.error) && (
        <ApplicationToolbar
          query={apps}
          end={
            view === 'tiles' && (
              <FilterMenu
                label="Sort"
                align="end"
                allLabel="Worst first"
                value={
                  sortKey === 'status' && sortDirection === 'asc'
                    ? ''
                    : `${sortKey}:${sortDirection}`
                }
                options={sortChoices}
                onChange={(next) => {
                  const [key, direction] = (next || 'status:asc').split(':')
                  apps.setSort(key as SortKey, direction as SortDirection)
                }}
              />
            )
          }
        />
      )}
      {content}
    </section>
  )
}
