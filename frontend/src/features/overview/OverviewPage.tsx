import { Link } from 'react-router-dom'
import { Banner } from '../../components/ui/Banner'
import { buttonClass } from '../../components/ui/button-class'
import { EmptyState } from '../../components/ui/EmptyState'
import { ErrorState } from '../../components/ui/ErrorState'
import { PageHeader } from '../../components/ui/PageHeader'
import { RefreshIndicator } from '../../components/ui/RefreshIndicator'
import { Skeleton } from '../../components/ui/Skeleton'
import { SplitLayout } from '../../components/ui/SplitLayout'
import { clockTime } from '../../lib/format'
import { attentionSentence } from '../../lib/summarise'
import { AttentionSection } from './AttentionSection'
import { DeliverySection } from './DeliverySection'
import { DiscoverySection } from './DiscoverySection'
import { FleetSection } from './FleetSection'
import { isEmptyFleet } from './overview-metrics'
import { useOverview } from './useOverview'
import './overview.css'

export function OverviewPage() {
  const { data, error, loading, refreshing, lastUpdated, reload } = useOverview()
  const overview = data?.overview
  const empty = overview !== undefined && isEmptyFleet(overview)

  return (
    <section className="page page--sheet overview" aria-labelledby="overview-heading">
      <PageHeader
        id="overview-heading"
        title="Overview"
        lead={
          overview ? (
            !empty && attentionSentence(overview.attention)
          ) : loading ? (
            <Skeleton width="min(480px, 80vw)" height={26} />
          ) : undefined
        }
        meta={
          // The verdict only covers what the API checks, so this says what.
          overview && !error && lastUpdated !== null ? (
            <span className="num">
              Checked {clockTime(lastUpdated)}: application status, cluster status and source syncs
            </span>
          ) : (
            <RefreshIndicator
              lastUpdated={lastUpdated}
              refreshing={refreshing}
              failed={Boolean(error)}
            />
          )
        }
        actions={
          !empty && (
            <Link className={buttonClass('primary')} to="/applications/new">
              Onboard application
            </Link>
          )
        }
      />

      {overview && error && (
        <Banner tone="error" title="Overview could not be refreshed" onRetry={() => void reload()}>
          {error.message}
        </Banner>
      )}

      {!overview && error ? (
        <ErrorState
          title="Overview could not be loaded"
          message={error.message}
          onRetry={() => void reload()}
        />
      ) : empty ? (
        <EmptyFleet />
      ) : (
        <>
          {!overview && (
            <p className="sr-only" role="status">
              Loading overview…
            </p>
          )}
          {/* With nothing to attend to, the fleet is the page. */}
          {overview?.attention.length === 0 ? (
            <FleetSection clusters={overview.clusters} fleet={data?.fleet} />
          ) : (
            <SplitLayout
              main={<AttentionSection items={overview?.attention} />}
              side={<FleetSection clusters={overview?.clusters} fleet={data?.fleet} />}
            />
          )}
          <DeliverySection apps={overview?.applications} />
          <DiscoverySection runs={overview?.syncRuns} />
        </>
      )}
    </section>
  )
}

function EmptyFleet() {
  return (
    <EmptyState
      title="Connect a cloud source to get started"
      titleAs="h2"
      description={
        <>
          KubeOps discovers clusters rather than registering them. Add a source to{' '}
          <code>config/cloud-sources.yaml</code> or the <code>cloud_sources</code> table, then run a
          sync. Clusters, applications, and sync activity appear here as they arrive.
        </>
      }
      action={
        <div className="overview-empty-actions">
          <Link className={buttonClass('primary')} to="/sources">
            Open cloud sources
          </Link>
          <Link className={buttonClass('secondary')} to="/applications/new">
            Onboard application
          </Link>
        </div>
      }
    />
  )
}
