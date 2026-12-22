import type { ReactNode } from 'react'
import type { ResourceNode } from '../../api/onboarding'
import { ChevronDownIcon } from '../../components/icons'
import { Switch } from '../../components/ui/Field'
import { FilterMenu, type FilterMenuOption } from '../../components/ui/FilterMenu'
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuLabel,
  MenuSeparator,
} from '../../components/ui/Menu'
import { SearchInput } from '../../components/ui/SearchInput'
import { StatusMark } from '../../components/ui/StatusMark'
import { Toolbar } from '../../components/ui/Toolbar'
import {
  countBy,
  healthFilterLabels,
  resourceHealthLabel,
  resourceSyncLabel,
  syncFilterLabels,
  type ResourceFilters,
} from '../../lib/resource-graph'
import { statusMeta, statusWord } from '../../lib/status'

type Props = {
  /** Everything reported, for the counts beside each choice. */
  nodes: ResourceNode[]
  filters: ResourceFilters
  onChange: (filters: ResourceFilters) => void
  summary: string
  /** Zoom, the view switch, and the like. */
  end: ReactNode
}

function statusOptions(
  domain: 'health' | 'sync',
  known: string[],
  counts: Map<string, number>,
  selected: string,
): FilterMenuOption[] {
  // Known states first in their usual order, then anything unexpected the API
  // reported, so a new state is filterable rather than invisible.
  return [...known, ...[...counts.keys()].filter((label) => !known.includes(label))]
    .filter((label) => counts.has(label) || label === selected)
    .map((label) => ({
      value: `${domain}:${label}`,
      group: domain === 'health' ? 'Health' : 'Sync',
      icon: <StatusMark tone={statusMeta(domain, label).tone} />,
      label: (
        <span className="resource-filter-option">
          {statusWord(domain, label)}
          <span className="resource-filter-count">{counts.get(label) ?? 0}</span>
        </span>
      ),
    }))
}

function kindSummary(kinds: string[]) {
  if (kinds.length === 0) return 'All'
  if (kinds.length <= 2) return kinds.join(', ')
  return `${kinds.length} kinds`
}

/** The one row of controls above both the tree and the list. */
export function ResourceToolbar({ nodes, filters, onChange, summary, end }: Props) {
  const set = (patch: Partial<ResourceFilters>) => onChange({ ...filters, ...patch })
  const kindCounts = countBy(nodes, (node) => node.kind)
  const status = filters.health
    ? `health:${filters.health}`
    : filters.sync
      ? `sync:${filters.sync}`
      : ''

  function setStatus(value: string) {
    const split = value.indexOf(':')
    const [domain, label] = [value.slice(0, split), value.slice(split + 1)]
    set({ health: domain === 'health' ? label : '', sync: domain === 'sync' ? label : '' })
  }

  return (
    <Toolbar
      label="Filter resources"
      search={
        <SearchInput
          label="Search resources"
          placeholder="Name or kind"
          value={filters.search}
          onChange={(search) => set({ search })}
        />
      }
      filters={
        <>
          <Menu
            align="start"
            className="filter-menu"
            trigger={
              <button
                type="button"
                className={`filter-button${filters.kinds.length ? ' is-active' : ''}`}
              >
                <span className="filter-button-label">Kind</span>{' '}
                <span className="filter-button-value">{kindSummary(filters.kinds)}</span>
                <ChevronDownIcon aria-hidden="true" />
              </button>
            }
          >
            <MenuLabel>Show kinds</MenuLabel>
            {[...kindCounts.keys()].sort().map((kind) => (
              <MenuCheckboxItem
                key={kind}
                checked={filters.kinds.includes(kind)}
                onCheckedChange={(checked) =>
                  set({
                    kinds: checked
                      ? [...filters.kinds, kind].sort()
                      : filters.kinds.filter((item) => item !== kind),
                  })
                }
              >
                <span className="resource-filter-option">
                  {kind}
                  <span className="resource-filter-count">{kindCounts.get(kind)}</span>
                </span>
              </MenuCheckboxItem>
            ))}
            {filters.kinds.length > 0 && (
              <>
                <MenuSeparator />
                <MenuItem onSelect={() => set({ kinds: [] })}>Show all kinds</MenuItem>
              </>
            )}
          </Menu>
          <FilterMenu
            label="Status"
            allLabel="Any"
            value={status}
            onChange={setStatus}
            options={[
              ...statusOptions(
                'health',
                healthFilterLabels,
                countBy(nodes, resourceHealthLabel),
                filters.health,
              ),
              ...statusOptions(
                'sync',
                syncFilterLabels,
                countBy(nodes, resourceSyncLabel),
                filters.sync,
              ),
            ]}
          />
          <Switch
            className="resource-hide-pods"
            label="Hide pods"
            title="Also hides ReplicaSets"
            checked={filters.hideReplicaSetsAndPods}
            onChange={(event) => set({ hideReplicaSetsAndPods: event.target.checked })}
          />
        </>
      }
      summary={summary}
      end={end}
    />
  )
}
