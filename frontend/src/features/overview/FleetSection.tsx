import { Link } from 'react-router-dom'
import type { Overview } from '../../api/overview'
import { ProviderLogo } from '../../components/BrandIcons'
import { StackedBar } from '../../components/charts/StackedBar'
import { EmptyState } from '../../components/ui/EmptyState'
import { Section } from '../../components/ui/Section'
import { Skeleton } from '../../components/ui/Skeleton'
import { StatusCells } from '../../components/ui/StatusCells'
import { useSyncInterval } from '../../hooks/useAutoSync'
import { useNow } from '../../hooks/useNow'
import { fleetRows, fleetSummary } from './fleet-map'
import { providerCounts, statusSegments } from './overview-metrics'
import type { FleetInventory } from './useOverview'

type Props = {
  /** Undefined while the first load is under way. */
  clusters: Overview['clusters'] | undefined
  fleet: FleetInventory | undefined
}

/** One square per cluster, one row per cloud source. */
export function FleetSection({ clusters, fleet }: Props) {
  return (
    <Section
      title="Fleet"
      meta={clusters && fleetSummary(clusters.total, clusters.series14d)}
      flush
    >
      {!clusters || !fleet ? (
        <div aria-hidden="true">
          {Array.from({ length: 5 }, (_, index) => (
            <div className="overview-row-skeleton" key={index}>
              <Skeleton width="35%" />
              <Skeleton width="50%" />
            </div>
          ))}
        </div>
      ) : fleet.state === 'ready' ? (
        <FleetMap sources={fleet.sources} clusters={fleet.clusters} />
      ) : (
        <FleetTotals clusters={clusters} failed={fleet.state === 'failed'} />
      )}
    </Section>
  )
}

function FleetMap({
  sources,
  clusters,
}: Omit<Extract<FleetInventory, { state: 'ready' }>, 'state'>) {
  const rows = fleetRows(sources, clusters, useSyncInterval(), useNow())
  if (rows.length === 0) {
    return (
      <EmptyState
        compact
        title="No cloud source is enabled"
        description="Clusters appear here once a source is enabled and has synced."
        action={<Link to="/sources">Open cloud sources</Link>}
      />
    )
  }
  return (
    <ul className="fleet-map">
      {rows.map((row) => (
        <li className="fleet-row" key={row.id}>
          <div className="fleet-source">
            <Link className="name-link" to={`/sources?source=${encodeURIComponent(row.id)}`}>
              {row.name}
            </Link>
            <span className="fleet-note" data-tone={row.tone}>
              {row.note}
            </span>
          </div>
          {row.cells.length > 0 ? (
            <StatusCells label={`Clusters in ${row.name}`} items={row.cells} />
          ) : (
            <span className="fleet-none">No clusters found</span>
          )}
        </li>
      ))}
    </ul>
  )
}

/** The same fleet as counts, for when there is no list to draw squares from. */
function FleetTotals({ clusters, failed }: { clusters: Overview['clusters']; failed: boolean }) {
  return (
    <div className="fleet-totals">
      <StackedBar
        label="Clusters by status"
        quietOk
        segments={statusSegments('cluster', clusters.byStatus, []).map((segment) => ({
          ...segment,
          href: `/clusters?${new URLSearchParams({ status: segment.id })}`,
        }))}
      />
      <ul className="fleet-providers" aria-label="Clusters by provider">
        {providerCounts(clusters.byProvider).map((entry) => (
          <li key={entry.id}>
            {entry.provider ? (
              <Link to={`/clusters?provider=${entry.provider}`}>
                <ProviderLogo provider={entry.provider} />
                {entry.label} {entry.value}
              </Link>
            ) : (
              `${entry.label} ${entry.value}`
            )}
          </li>
        ))}
      </ul>
      {failed && (
        <p className="fleet-none">
          The cluster list could not be loaded, so only totals are shown.
        </p>
      )}
    </div>
  )
}
