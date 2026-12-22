import type { ReactNode } from 'react'
import type { OnboardingStatus } from '../../api/onboarding'
import { FilterMenu } from '../../components/ui/FilterMenu'
import { SearchInput } from '../../components/ui/SearchInput'
import { Segments } from '../../components/ui/Segments'
import { Toolbar } from '../../components/ui/Toolbar'
import { plural } from '../../lib/format'
import { statusMeta } from '../../lib/status'
import type { ApplicationsQuery } from './useApplicationsQuery'

type Props = {
  query: ApplicationsQuery
  /** The matrix's sort menu; the table sorts by its headers. */
  end: ReactNode
}

function summarise({
  loaded,
  total,
  filteredGroups,
  hasFilters,
  includeOffboarded,
}: ApplicationsQuery) {
  if (!loaded) return ''
  if (includeOffboarded) {
    return `${filteredGroups.length} offboarded`
  }
  return hasFilters
    ? `${filteredGroups.length} of ${plural(total, 'application')}`
    : plural(total, 'application')
}

/** Everything that narrows the list. Filters live in the URL; see `useApplicationsQuery`. */
export function ApplicationToolbar({ query, end }: Props) {
  const { filters, updateParams, statusCounts, environmentOptions } = query
  const { status, environment, search } = filters

  return (
    <Toolbar
      label="Filter applications"
      summary={summarise(query)}
      end={end}
      search={
        <SearchInput
          label="Search applications by name or namespace"
          placeholder="Name or namespace"
          value={filters.searchDraft}
          onChange={query.setSearchDraft}
        />
      }
      filters={
        <>
          <Segments<OnboardingStatus | 'all'>
            label="Status"
            value={status || 'all'}
            onChange={(next) => updateParams({ status: next === 'all' ? '' : next })}
            options={[
              { value: 'all', label: 'All', count: query.scopedTotal ?? undefined },
              ...statusCounts.map((entry) => {
                const meta = statusMeta('lifecycle', entry.status)
                return {
                  value: entry.status,
                  label: meta.label,
                  tone: meta.tone,
                  count: entry.count ?? undefined,
                }
              }),
            ]}
          />
          <FilterMenu
            label="Environment"
            allLabel="All"
            value={environment}
            options={environmentOptions.map((item) => ({ value: item, label: item }))}
            onChange={(next) => updateParams({ environment: next })}
          />
        </>
      }
      chips={
        (search || environment) && (
          <div className="chip-row">
            {search && (
              <span className="chip">
                Name <strong>{search}</strong>
                <button
                  type="button"
                  className="chip-remove"
                  aria-label={`Remove name filter ${search}`}
                  onClick={query.clearSearch}
                >
                  ×
                </button>
              </span>
            )}
            {environment && (
              <span className="chip">
                Environment <strong>{environment}</strong>
                <button
                  type="button"
                  className="chip-remove"
                  aria-label={`Remove environment filter ${environment}`}
                  onClick={() => updateParams({ environment: '' })}
                >
                  ×
                </button>
              </span>
            )}
            {/* With nothing left, the empty state below offers this instead. */}
            {query.filteredGroups.length > 0 && (
              <button type="button" className="link-button" onClick={query.clearAllFilters}>
                Clear filters
              </button>
            )}
          </div>
        )
      }
    />
  )
}
