import { Link } from 'react-router-dom'
import type { Overview } from '../../api/overview'
import { StackedBar } from '../../components/charts/StackedBar'
import { EmptyState } from '../../components/ui/EmptyState'
import { Section } from '../../components/ui/Section'
import { Skeleton } from '../../components/ui/Skeleton'
import { StatusMark } from '../../components/ui/StatusMark'
import { plural } from '../../lib/format'
import { statusMeta } from '../../lib/status'
import {
  applicationStatusOrder,
  statusSegments,
  targetHealthOrder,
  targetSyncOrder,
} from './overview-metrics'

/** How the releases and their targets stand. */
export function DeliverySection({ apps }: { apps: Overview['applications'] | undefined }) {
  return (
    <Section
      title="Delivery"
      meta={apps && apps.total > 0 && plural(apps.targets.total, 'target')}
      actions={<Link to="/applications">All applications</Link>}
      flush
    >
      {apps && apps.total === 0 ? (
        <EmptyState
          compact
          title="No applications onboarded yet"
          description="Onboard one and its health across clusters shows up here."
        />
      ) : (
        <div className="overview-columns">
          <div className="overview-bars">
            {!apps ? (
              <>
                <Skeleton height={44} />
                <Skeleton height={44} />
              </>
            ) : (
              <>
                <div>
                  <h3>Health</h3>
                  <StackedBar
                    label="Targets by health"
                    quietOk
                    segments={statusSegments('health', apps.targets.byHealth, targetHealthOrder)}
                  />
                </div>
                <div>
                  <h3>Sync</h3>
                  <StackedBar
                    label="Targets by sync"
                    quietOk
                    segments={statusSegments('sync', apps.targets.bySync, targetSyncOrder)}
                  />
                </div>
              </>
            )}
          </div>
          <div>
            <h3>Releases by status</h3>
            {!apps ? (
              <Skeleton height={96} />
            ) : (
              <ul className="release-counts">
                {statusSegments('lifecycle', apps.byStatus, applicationStatusOrder).map(
                  (segment) => {
                    const { tone, inFlight } = statusMeta('lifecycle', segment.id)
                    return (
                      <li key={segment.id}>
                        <Link to={`/applications?status=${encodeURIComponent(segment.id)}`}>
                          <StatusMark tone={tone} inFlight={inFlight} />
                          <span>{segment.label}</span> <strong>{segment.value}</strong>
                        </Link>
                      </li>
                    )
                  },
                )}
              </ul>
            )}
          </div>
        </div>
      )}
    </Section>
  )
}
